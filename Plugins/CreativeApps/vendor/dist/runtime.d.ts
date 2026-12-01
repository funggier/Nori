import { type GatewayConfig } from "./config.js";
export declare function resolveConfigPath(): Promise<string | null>;
export declare function loadRuntimeConfig(): Promise<GatewayConfig>;
export declare function logDiagnostic(message: string, details?: unknown): void;
