import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { createConditionalReadCache } from "./conditional-read-cache.js";
function statusResult(payload) {
    const text = JSON.stringify(payload, null, 2);
    return {
        content: [{ type: "text", text }],
        structuredContent: payload
    };
}
const conditionalReadSchema = z.object({
    known_digest: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
    cache_max_age_ms: z.number().int().min(0).max(300000).optional()
});
async function conditionalStatusResult(cache, cacheKey, args, payloadFactory) {
    let payload;
    const result = await cache.run({
        cacheKey,
        knownDigest: args.known_digest,
        cacheMaxAgeMs: args.cache_max_age_ms ?? 0,
        execute: () => {
            payload = payloadFactory();
            return JSON.stringify(payload, null, 2);
        }
    });
    const metadata = {
        result_digest_sha256: result.resultDigestSha256,
        result_bytes: result.resultBytes,
        result_chars: result.resultChars,
        returned_chars: result.returnedChars,
        not_modified: result.notModified,
        result_suppressed: result.resultSuppressed,
        cache_hit: result.cacheHit,
        execution_skipped: result.executionSkipped,
        cache_age_ms: result.cacheAgeMs,
        content_retained: result.contentRetained
    };
    if (result.notModified)
        return statusResult(metadata);
    return statusResult({ ...(payload ?? {}), ...metadata });
}
function promptSchema(prompt) {
    const shape = {};
    for (const arg of prompt.arguments ?? []) {
        const schema = arg.description ? z.string().describe(arg.description) : z.string();
        shape[arg.name] = arg.required ? schema : schema.optional();
    }
    return z.object(shape);
}
function resourceMetadata(resource) {
    return {
        title: resource.title,
        description: resource.description,
        mimeType: resource.mimeType,
        size: resource.size,
        annotations: resource.annotations
    };
}
export function createGatewayServer(manager, connections) {
    const server = new McpServer({ name: "VGate", version: "0.1.5" });
    const proxiedTools = new Map();
    const proxiedPrompts = new Map();
    const proxiedResources = new Map();
    const controlReadCache = createConditionalReadCache({ maxEntries: 16, maxCacheAgeMs: 300000 });
    let registrationFrozen = false;
    const clientReconnectRequired = () => manager.listTools().some((tool) => !proxiedTools.has(tool.upstreamName));
    const registerProxyTool = (tool) => {
        const inputSchema = fromJsonSchema(tool.inputSchema);
        const outputSchema = tool.outputSchema ? fromJsonSchema(tool.outputSchema) : undefined;
        const config = {
            description: tool.description ?? ("Proxied from " + tool.providerId + ":" + tool.downstreamName),
            inputSchema,
            annotations: tool.annotations
        };
        if (outputSchema)
            config.outputSchema = outputSchema;
        const handle = server.registerTool(tool.upstreamName, config, async (args) => {
            const normalized = args && typeof args === "object" && !Array.isArray(args)
                ? args
                : {};
            return await manager.callTool(tool.upstreamName, normalized);
        });
        proxiedTools.set(tool.upstreamName, handle);
    };
    const registerProxyPrompt = (prompt) => {
        const handle = server.registerPrompt(prompt.upstreamName, {
            description: prompt.description,
            argsSchema: promptSchema(prompt)
        }, async (args) => {
            const normalized = Object.fromEntries(Object.entries(args ?? {}).filter((entry) => typeof entry[1] === "string"));
            return await manager.getPrompt(prompt.upstreamName, normalized);
        });
        proxiedPrompts.set(prompt.upstreamName, handle);
    };
    const registerProxyResource = (resource) => {
        const handle = server.registerResource(resource.upstreamName, resource.upstreamUri, resourceMetadata(resource), async (uri) => await manager.readResource(uri.href));
        proxiedResources.set(resource.upstreamUri, handle);
    };
    const reconcileCapabilities = () => {
        const tools = new Map(manager.listTools().map((tool) => [tool.upstreamName, tool]));
        for (const [name, handle] of proxiedTools) {
            if (!tools.has(name)) {
                handle.remove();
                proxiedTools.delete(name);
            }
        }
        for (const [name, tool] of tools) {
            const old = proxiedTools.get(name);
            if (!old) {
                // MCP SDK v2 forbids registering new tool capabilities on a connected transport.
                // Stable vgate_provider_invoke can route to newly configured providers immediately.
                if (!registrationFrozen)
                    registerProxyTool(tool);
                continue;
            }
            const inputSchema = fromJsonSchema(tool.inputSchema);
            const outputSchema = tool.outputSchema ? fromJsonSchema(tool.outputSchema) : undefined;
            old.update({
                description: tool.description ?? ("Proxied from " + tool.providerId + ":" + tool.downstreamName),
                paramsSchema: inputSchema,
                outputSchema: outputSchema,
                annotations: tool.annotations,
                callback: async (args) => {
                    const normalized = args && typeof args === "object" && !Array.isArray(args)
                        ? args
                        : {};
                    return await manager.callTool(name, normalized);
                }
            });
        }
        const prompts = new Map(manager.listPrompts().map((prompt) => [prompt.upstreamName, prompt]));
        for (const [name, handle] of proxiedPrompts) {
            if (!prompts.has(name)) {
                handle.remove();
                proxiedPrompts.delete(name);
            }
        }
        for (const [name, prompt] of prompts) {
            const old = proxiedPrompts.get(name);
            if (old)
                old.remove();
            proxiedPrompts.delete(name);
            if (!registrationFrozen)
                registerProxyPrompt(prompt);
        }
        const resources = new Map(manager.listResources().map((resource) => [resource.upstreamUri, resource]));
        for (const [uri, handle] of proxiedResources) {
            if (!resources.has(uri)) {
                handle.remove();
                proxiedResources.delete(uri);
            }
        }
        for (const [uri, resource] of resources) {
            const old = proxiedResources.get(uri);
            if (old)
                old.remove();
            proxiedResources.delete(uri);
            if (!registrationFrozen)
                registerProxyResource(resource);
        }
    };
    server.registerTool("vgate_status", {
        description: "Return VGate gateway and downstream provider health. Supports SHA-256 conditional reads and a bounded digest-only metadata cache.",
        inputSchema: conditionalReadSchema
    }, async (args) => conditionalStatusResult(controlReadCache, "vgate_status:v1", args, () => ({
        gateway: { name: "VGate", version: "0.1.5" },
        ...manager.snapshot()
    })));
    server.registerTool("vgate_list_providers", {
        description: "List configured downstream MCP providers and discovered capability counts. Supports SHA-256 conditional reads and a bounded digest-only metadata cache.",
        inputSchema: conditionalReadSchema
    }, async (args) => conditionalStatusResult(controlReadCache, "vgate_list_providers:v1", args, () => manager.snapshot()));
    const providerId = z.enum(["roblox", "blender", "unity", "godot", "monogame", "clipstudio"]);
    server.registerTool("vgate_provider_tools", {
        description: "Read the live MCP tool catalog for a connected editor, including allowed tool names and input schemas. An empty list with a disabled or failed state means the bridge is not usable. Newly connected tools appear immediately.",
        inputSchema: z.object({ provider: providerId.optional() })
    }, async ({ provider }) => {
        const live = manager.snapshot().providers;
        const tools = manager.listTools().filter(tool => !provider || tool.providerId === provider)
            .map(tool => ({ name: tool.upstreamName, description: tool.description,
                inputSchema: tool.inputSchema, annotations: tool.annotations }));
        return statusResult({ providers: provider ? { [provider]: live[provider] } : live, tools });
    });
    server.registerTool("vgate_provider_invoke", {
        description: "Call a currently discovered, policy-allowed downstream tool even when a newly configured provider has not yet appeared in this ChatGPT session's tool catalog. Uses the same provider routes and policies as direct proxy tools.",
        inputSchema: z.object({
            toolName: z.string().regex(/^[a-z][a-z0-9_-]*__[A-Za-z0-9_-]+$/),
            args: z.record(z.string(), z.unknown()).default({})
        })
    }, async ({ toolName, args }) => {
        try {
            return await manager.callTool(toolName, args);
        }
        catch (error) {
            return {
                isError: true,
                content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }]
            };
        }
    });
    if (connections) {
        const connectionError = (error) => ({
            isError: true,
            content: [{
                    type: "text",
                    text: error instanceof Error ? error.message : String(error)
                }]
        });
        server.registerTool("vgate_provider_connections", {
            description: "List supported program connection settings, saved per-machine values, and current provider states. Settings are stored locally and are not part of the source repo or release.",
            inputSchema: z.object({})
        }, async () => {
            try {
                return statusResult(await connections.list());
            }
            catch (error) {
                return connectionError(error);
            }
        });
        server.registerTool("vgate_provider_discover", {
            description: "Inspect safe known local-program discovery hints. For CLIP STUDIO PAINT, detect a running or registered installation without launching arbitrary executables.",
            inputSchema: z.object({ provider: z.enum(["roblox", "blender", "unity", "godot", "monogame", "clipstudio"]) })
        }, async ({ provider }) => {
            try {
                return statusResult(await connections.discover(provider));
            }
            catch (error) {
                return connectionError(error);
            }
        });
        server.registerTool("vgate_provider_configure", {
            description: "Persist and activate allowlisted per-machine program connection settings. Supports Clip Studio executablePath or autoDetect, Godot projectPath, MonoGame allowedRoot, Blender loopback host/port. Unity and Roblox use their existing connector discovery; this tool enables them. Cannot alter MCP executable command, arguments, or arbitrary environment variables.",
            inputSchema: z.object({
                provider: z.enum(["roblox", "blender", "unity", "godot", "monogame", "clipstudio"]),
                autoDetect: z.boolean().optional(),
                executablePath: z.string().optional(),
                allowedRoot: z.string().optional(),
                projectPath: z.string().optional(),
                host: z.string().optional(),
                port: z.number().int().optional()
            })
        }, async ({ provider, autoDetect, ...values }) => {
            try {
                const input = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
                const result = await connections.configure(provider, input, autoDetect ?? false);
                reconcileCapabilities();
                controlReadCache.clear();
                return statusResult({ ...result, clientReconnectRequired: clientReconnectRequired() });
            }
            catch (error) {
                return connectionError(error);
            }
        });
        server.registerTool("vgate_provider_forget", {
            description: "Forget a provider's saved machine-specific settings and disable that provider, including any stale path in the older local config. Can be reconnected later using vgate_provider_configure.",
            inputSchema: z.object({ provider: z.enum(["roblox", "blender", "unity", "godot", "monogame", "clipstudio"]) })
        }, async ({ provider }) => {
            try {
                const result = await connections.forget(provider);
                reconcileCapabilities();
                controlReadCache.clear();
                return statusResult({ ...result, clientReconnectRequired: clientReconnectRequired() });
            }
            catch (error) {
                return connectionError(error);
            }
        });
        server.registerTool("vgate_provider_set_enabled", {
            description: "Disconnect a creative MCP provider while preserving its saved settings (enabled=false), or reconnect using those settings (enabled=true). Reports real bridge state in live.state. Use configure for a new connection and forget only to erase saved settings.",
            inputSchema: z.object({ provider: providerId, enabled: z.boolean() })
        }, async ({ provider, enabled }) => {
            try {
                const result = await connections.setEnabled(provider, enabled);
                reconcileCapabilities();
                controlReadCache.clear();
                return statusResult(result);
            }
            catch (error) {
                return connectionError(error);
            }
        });
    }
    server.registerTool("vgate_refresh", {
        description: "Reconnect downstream MCP providers, re-discover capabilities, and reconcile the upstream surface.",
        inputSchema: z.object({})
    }, async () => {
        if (connections)
            await connections.reload();
        else
            await manager.refresh();
        reconcileCapabilities();
        controlReadCache.clear();
        return statusResult({ refreshed: true, clientReconnectRequired: clientReconnectRequired(), ...manager.snapshot() });
    });
    reconcileCapabilities();
    registrationFrozen = true;
    return { server, reconcileCapabilities };
}
//# sourceMappingURL=gateway.js.map
