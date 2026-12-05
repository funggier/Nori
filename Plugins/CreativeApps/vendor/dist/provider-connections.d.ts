import { MachineProviderRegistry } from "./provider-settings.js";
import { type ProgramInspection } from "./program-discovery.js";
import type { GatewayConfig } from "./config.js";
import type { ProviderManager } from "./providers/manager.js";
export interface ProviderDiscoveryResult {
    provider: string;
    description: string;
    fields: string[];
    discovery: string;
    candidates: Array<Record<string, string | number>>;
    inspection: ProgramInspection;
    configured: boolean;
}
export declare class ProviderConnectionController {
    private readonly base;
    private readonly manager;
    readonly registry: MachineProviderRegistry;
    private queue;
    constructor(base: GatewayConfig, manager: ProviderManager, registry: MachineProviderRegistry);
    list(): Promise<{
        catalog: Record<"roblox" | "blender" | "unity" | "godot" | "monogame" | "clipstudio", {
            description: string;
            fields: string[];
            discovery: string;
        }>;
        saved: Partial<Record<"roblox" | "blender" | "unity" | "godot" | "monogame" | "clipstudio", import("./provider-settings.js").MachineProviderRecord>>;
        live: {
            activeProfile?: string;
            providers: Record<string, {
                state: "error" | "disabled" | "connecting" | "ready" | "degraded";
                transport: "stdio" | "http";
                toolCount: number;
                promptCount: number;
                resourceCount: number;
                resourceTemplateCount: number;
                lastError?: string;
            }>;
        };
    }>;
    discover(provider: string): Promise<ProviderDiscoveryResult>;
    private serialized;
    setEnabled(provider: string, enabled: boolean): ReturnType<ProviderConnectionController["configure"]>;
    configure(provider: string, values: Record<string, unknown>, autoDetect?: boolean): Promise<{
        provider: string;
        saved: import("./provider-settings.js").MachineProviderRecord;
        live: {
            state: "error" | "disabled" | "connecting" | "ready" | "degraded";
            transport: "stdio" | "http";
            toolCount: number;
            promptCount: number;
            resourceCount: number;
            resourceTemplateCount: number;
            lastError?: string;
        };
    }>;
    reload(): Promise<{
        activeProfile?: string;
        providers: Record<string, {
            state: "error" | "disabled" | "connecting" | "ready" | "degraded";
            transport: "stdio" | "http";
            toolCount: number;
            promptCount: number;
            resourceCount: number;
            resourceTemplateCount: number;
            lastError?: string;
        }>;
    }>;
    forget(provider: string): Promise<{
        provider: string;
        saved: import("./provider-settings.js").MachineProviderRecord;
        live: {
            state: "error" | "disabled" | "connecting" | "ready" | "degraded";
            transport: "stdio" | "http";
            toolCount: number;
            promptCount: number;
            resourceCount: number;
            resourceTemplateCount: number;
            lastError?: string;
        };
    }>;
}
