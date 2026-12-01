import { type Server as HttpServer } from "node:http";
import type { ProviderManager } from "./providers/manager.js";
import type { ProviderConnectionController } from "./provider-connections.js";
export interface GatewayHttpOptions {
    host: string;
    port: number;
    path: string;
}
export interface GatewayHttpHandle {
    server: HttpServer;
    url: string;
    close(): Promise<void>;
}
export declare function startGatewayHttp(manager: ProviderManager, options: GatewayHttpOptions, connections?: ProviderConnectionController): Promise<GatewayHttpHandle>;
