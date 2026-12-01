import { McpServer } from "@modelcontextprotocol/server";
import type { ProviderManager } from "./providers/manager.js";
import type { ProviderConnectionController } from "./provider-connections.js";
export interface GatewayServerBundle {
    server: McpServer;
    reconcileCapabilities(): void;
}
export declare function createGatewayServer(manager: ProviderManager, connections?: ProviderConnectionController): GatewayServerBundle;
