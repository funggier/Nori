import type { GatewayConfig } from "../config.js";
type ProviderStateName = "disabled" | "connecting" | "ready" | "degraded" | "error";
export interface DiscoveredTool {
    providerId: string;
    downstreamName: string;
    upstreamName: string;
    description?: string;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    annotations?: Record<string, unknown>;
}
export interface DiscoveredPrompt {
    providerId: string;
    downstreamName: string;
    upstreamName: string;
    title?: string;
    description?: string;
    arguments?: Array<{
        name: string;
        description?: string;
        required?: boolean;
    }>;
}
export interface DiscoveredResource {
    providerId: string;
    downstreamUri: string;
    upstreamUri: string;
    upstreamName: string;
    title?: string;
    description?: string;
    mimeType?: string;
    size?: number;
    annotations?: Record<string, unknown>;
}
export declare class ProviderManager {
    private config;
    private readonly runtimes;
    private readonly routes;
    private readonly promptRoutes;
    private readonly resourceRoutes;
    constructor(config: GatewayConfig);
    private readonly unconfigured;
    private initializeRuntimes;
    connectAll(): Promise<void>;
    reloadConfig(next: GatewayConfig): Promise<void>;
    private connectOne;
    listTools(): DiscoveredTool[];
    listPrompts(): DiscoveredPrompt[];
    listResources(): DiscoveredResource[];
    callTool(upstreamName: string, args: Record<string, unknown>): Promise<any>;
    getPrompt(upstreamName: string, args: Record<string, string>): Promise<any>;
    readResource(upstreamUri: string): Promise<any>;
    snapshot(): {
        activeProfile?: string;
        providers: Record<string, {
            state: ProviderStateName;
            transport: "stdio" | "http";
            toolCount: number;
            promptCount: number;
            resourceCount: number;
            resourceTemplateCount: number;
            lastError?: string;
        }>;
    };
    close(): Promise<void>;
    refresh(): Promise<void>;
}
export {};
