import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { parseGatewayConfig, loadGatewayConfig } from "./config.js";
export async function resolveConfigPath() {
    const candidate = resolve(process.env.VGATE_CONFIG ?? "vgate.local.json");
    try {
        await access(candidate);
        return candidate;
    }
    catch {
        return null;
    }
}
export async function loadRuntimeConfig() {
    const path = await resolveConfigPath();
    if (!path)
        return parseGatewayConfig({ version: 1, providers: {} });
    return loadGatewayConfig(path);
}
export function logDiagnostic(message, details) {
    const suffix = details === undefined ? "" : " " + (typeof details === "string" ? details : JSON.stringify(details));
    process.stderr.write("[VGate] " + message + suffix + "\n");
}
//# sourceMappingURL=runtime.js.map