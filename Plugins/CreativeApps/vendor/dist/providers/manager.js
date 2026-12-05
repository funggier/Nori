import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { selectProviders } from "../config.js";
import { makeUpstreamName } from "../namespace.js";
import { toolAllowed } from "../policy.js";
function inheritedEnvironment(extra) {
    const base = Object.fromEntries(Object.entries(process.env).filter((entry) => typeof entry[1] === "string"));
    return { ...base, ...extra };
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function upstreamResourceUri(providerId, downstreamUri) {
    return "vgate://" + providerId + "/" + encodeURIComponent(downstreamUri);
}
export class ProviderManager {
    config;
    runtimes = new Map();
    routes = new Map();
    promptRoutes = new Map();
    resourceRoutes = new Map();
    constructor(config) {
        this.config = config;
        this.initializeRuntimes();
    }
    unconfigured = new Set();
    initializeRuntimes() {
        const active = this.config.activeProfile
            ? new Set(this.config.profiles[this.config.activeProfile]?.providers ?? [])
            : null;
        for (const [id, provider] of Object.entries(this.config.providers)) {
            if (active && !active.has(id))
                continue;
            let resolved = provider;
            let configured = provider.enabled;
            let lastError;
            if (configured) {
                try {
                    const selected = selectProviders({
                        ...this.config, activeProfile: undefined, profiles: {}, providers: { [id]: provider }
                    });
                    resolved = selected[0]?.[1] ?? provider;
                }
                catch (error) {
                    configured = false;
                    lastError = "Missing provider configuration: " + errorMessage(error);
                }
            }
            this.runtimes.set(id, {
                id, config: resolved, state: "disabled", tools: [], prompts: [],
                resources: [], resourceTemplateCount: 0,
                lastError: configured ? undefined : lastError ?? "Provider disabled in local settings."
            });
            if (!configured)
                this.unconfigured.add(id);
        }
    }
    async connectAll() {
        for (const runtime of this.runtimes.values()) {
            if (this.unconfigured.has(runtime.id))
                continue;
            await this.connectOne(runtime);
        }
    }
    async reloadConfig(next) {
        await this.close();
        this.runtimes.clear();
        this.unconfigured.clear();
        this.config = next;
        this.initializeRuntimes();
        await this.connectAll();
    }
    markUnavailable(runtime, message) {
        for (const routes of [this.routes, this.promptRoutes, this.resourceRoutes]) {
            for (const [name, route] of routes) {
                if (route.providerId === runtime.id)
                    routes.delete(name);
            }
        }
        runtime.state = "error";
        runtime.lastError = message;
        runtime.client = undefined;
        runtime.transport = undefined;
        runtime.tools = [];
        runtime.prompts = [];
        runtime.resources = [];
        runtime.resourceTemplateCount = 0;
    }
    async connectOne(runtime) {
        runtime.state = "connecting";
        runtime.lastError = undefined;
        let client;
        let transport;
        let closed = false;
        try {
            client = new Client({ name: "vgate-" + runtime.id, version: "0.1.5" }, { versionNegotiation: { mode: "auto", probe: { timeoutMs: Math.min(runtime.config.timeoutMs, 5000) } } });
            client.onclose = () => {
                closed = true;
                if (runtime.client === client)
                    this.markUnavailable(runtime, "MCP connection closed. Reconnect this provider to discover its tools again.");
            };
            if (runtime.config.transport === "stdio") {
                transport = new StdioClientTransport({
                    command: runtime.config.command,
                    args: runtime.config.args,
                    cwd: runtime.config.cwd,
                    env: inheritedEnvironment(runtime.config.env)
                });
            }
            else {
                transport = new StreamableHTTPClientTransport(new URL(runtime.config.url), {
                    requestInit: { headers: runtime.config.headers }
                });
            }
            await client.connect(transport, { timeout: runtime.config.timeoutMs, maxTotalTimeout: runtime.config.timeoutMs });
            const capabilities = client.getServerCapabilities();
            const listed = await client.listTools(undefined, {
                timeout: runtime.config.timeoutMs,
                maxTotalTimeout: runtime.config.timeoutMs,
                cacheMode: "refresh"
            });
            const tools = [];
            const localNames = new Set();
            for (const tool of listed.tools) {
                if (!toolAllowed(tool.name, runtime.config.toolPolicy))
                    continue;
                const upstreamName = makeUpstreamName(runtime.id, tool.name);
                if (localNames.has(upstreamName) || this.routes.has(upstreamName)) {
                    runtime.state = "degraded";
                    runtime.lastError = "Capability collision for " + upstreamName;
                    continue;
                }
                localNames.add(upstreamName);
                const discovered = {
                    providerId: runtime.id,
                    downstreamName: tool.name,
                    upstreamName,
                    description: tool.description,
                    inputSchema: (tool.inputSchema ?? { type: "object" }),
                    outputSchema: tool.outputSchema,
                    annotations: tool.annotations
                };
                tools.push(discovered);
                this.routes.set(upstreamName, discovered);
            }
            const prompts = [];
            if (capabilities?.prompts) {
                const listedPrompts = await client.listPrompts(undefined, {
                    timeout: runtime.config.timeoutMs,
                    maxTotalTimeout: runtime.config.timeoutMs,
                    cacheMode: "refresh"
                });
                for (const prompt of listedPrompts.prompts) {
                    const upstreamName = makeUpstreamName(runtime.id, prompt.name);
                    if (this.promptRoutes.has(upstreamName)) {
                        runtime.state = "degraded";
                        runtime.lastError = "Prompt collision for " + upstreamName;
                        continue;
                    }
                    const discovered = {
                        providerId: runtime.id,
                        downstreamName: prompt.name,
                        upstreamName,
                        title: prompt.title,
                        description: prompt.description,
                        arguments: prompt.arguments?.map((arg) => ({
                            name: arg.name,
                            description: arg.description,
                            required: arg.required
                        }))
                    };
                    prompts.push(discovered);
                    this.promptRoutes.set(upstreamName, discovered);
                }
            }
            const resources = [];
            let resourceTemplateCount = 0;
            if (capabilities?.resources) {
                const listedResources = await client.listResources(undefined, {
                    timeout: runtime.config.timeoutMs,
                    maxTotalTimeout: runtime.config.timeoutMs,
                    cacheMode: "refresh"
                });
                for (const resource of listedResources.resources) {
                    const upstreamName = makeUpstreamName(runtime.id, resource.name);
                    const upstreamUri = upstreamResourceUri(runtime.id, resource.uri);
                    if (this.resourceRoutes.has(upstreamUri)) {
                        runtime.state = "degraded";
                        runtime.lastError = "Resource collision for " + upstreamUri;
                        continue;
                    }
                    const discovered = {
                        providerId: runtime.id,
                        downstreamUri: resource.uri,
                        upstreamUri,
                        upstreamName,
                        title: resource.title,
                        description: resource.description,
                        mimeType: resource.mimeType,
                        size: resource.size,
                        annotations: resource.annotations
                    };
                    resources.push(discovered);
                    this.resourceRoutes.set(upstreamUri, discovered);
                }
                try {
                    const templates = await client.listResourceTemplates(undefined, {
                        timeout: runtime.config.timeoutMs,
                        maxTotalTimeout: runtime.config.timeoutMs,
                        cacheMode: "refresh"
                    });
                    resourceTemplateCount = templates.resourceTemplates.length;
                }
                catch {
                    resourceTemplateCount = 0;
                }
            }
            if (closed)
                throw new Error("MCP connection closed during discovery.");
            runtime.client = client;
            runtime.transport = transport;
            runtime.tools = tools;
            runtime.prompts = prompts;
            runtime.resources = resources;
            runtime.resourceTemplateCount = resourceTemplateCount;
            if (runtime.state !== "degraded")
                runtime.state = "ready";
        }
        catch (error) {
            this.markUnavailable(runtime, errorMessage(error));
            try {
                await client?.close();
            }
            catch { }
            if (!client) {
                try {
                    await transport?.close();
                }
                catch { }
            }
        }
    }
    listTools() {
        return [...this.routes.values()].sort((a, b) => a.upstreamName.localeCompare(b.upstreamName));
    }
    listPrompts() {
        return [...this.promptRoutes.values()].sort((a, b) => a.upstreamName.localeCompare(b.upstreamName));
    }
    listResources() {
        return [...this.resourceRoutes.values()].sort((a, b) => a.upstreamName.localeCompare(b.upstreamName));
    }
    async callTool(upstreamName, args) {
        const route = this.routes.get(upstreamName);
        if (!route)
            throw new Error("Unknown or stale VGate route: " + upstreamName);
        const runtime = this.runtimes.get(route.providerId);
        if (!runtime?.client || (runtime.state !== "ready" && runtime.state !== "degraded")) {
            throw new Error("Provider is not ready for route: " + upstreamName);
        }
        if (!toolAllowed(route.downstreamName, runtime.config.toolPolicy)) {
            throw new Error("Route blocked by current provider policy: " + upstreamName);
        }
        return runtime.client.callTool({ name: route.downstreamName, arguments: args }, { timeout: runtime.config.timeoutMs, maxTotalTimeout: runtime.config.timeoutMs });
    }
    async getPrompt(upstreamName, args) {
        const route = this.promptRoutes.get(upstreamName);
        if (!route)
            throw new Error("Unknown or stale VGate prompt route: " + upstreamName);
        const runtime = this.runtimes.get(route.providerId);
        if (!runtime?.client)
            throw new Error("Provider is not ready for prompt: " + upstreamName);
        return runtime.client.getPrompt({ name: route.downstreamName, arguments: args }, { timeout: runtime.config.timeoutMs, maxTotalTimeout: runtime.config.timeoutMs });
    }
    async readResource(upstreamUri) {
        const route = this.resourceRoutes.get(upstreamUri);
        if (!route)
            throw new Error("Unknown or stale VGate resource route: " + upstreamUri);
        const runtime = this.runtimes.get(route.providerId);
        if (!runtime?.client)
            throw new Error("Provider is not ready for resource: " + upstreamUri);
        const result = await runtime.client.readResource({ uri: route.downstreamUri }, { timeout: runtime.config.timeoutMs, maxTotalTimeout: runtime.config.timeoutMs, cacheMode: "refresh" });
        return {
            ...result,
            contents: result.contents.map((content) => ({ ...content, uri: upstreamUri }))
        };
    }
    snapshot() {
        return {
            activeProfile: this.config.activeProfile,
            providers: Object.fromEntries([...this.runtimes.entries()].map(([id, runtime]) => [id, {
                    state: runtime.state,
                    transport: runtime.config.transport,
                    toolCount: runtime.tools.length,
                    promptCount: runtime.prompts.length,
                    resourceCount: runtime.resources.length,
                    resourceTemplateCount: runtime.resourceTemplateCount,
                    lastError: runtime.lastError
                }]))
        };
    }
    async close() {
        this.routes.clear();
        this.promptRoutes.clear();
        this.resourceRoutes.clear();
        for (const runtime of this.runtimes.values()) {
            const client = runtime.client;
            runtime.client = undefined;
            try {
                await client?.close();
            }
            catch { }
            runtime.transport = undefined;
            runtime.tools = [];
            runtime.prompts = [];
            runtime.resources = [];
            runtime.resourceTemplateCount = 0;
            runtime.state = "disabled";
        }
    }
    async refresh() {
        await this.close();
        await this.connectAll();
    }
}
//# sourceMappingURL=manager.js.map
