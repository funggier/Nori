import type { GatewayConfig } from "./config.js";
type ProviderId = "roblox" | "blender" | "unity" | "godot" | "monogame" | "clipstudio";
type Values = Record<string, string | number>;
export interface MachineProviderRecord {
    enabled: boolean;
    values: Values;
}
export type MachineProviderRecords = Partial<Record<ProviderId, MachineProviderRecord>>;
export declare const providerSettingCatalog: Record<ProviderId, {
    description: string;
    fields: string[];
    discovery: string;
}>;
export declare class MachineProviderRegistry {
    readonly filePath: string;
    constructor(filePath: string);
    list(): Promise<MachineProviderRecords>;
    private persist;
    save(provider: string, input: Record<string, unknown>): Promise<MachineProviderRecord>;
    setEnabled(provider: string, enabled: boolean): Promise<MachineProviderRecord>;
    forget(provider: string): Promise<MachineProviderRecord>;
}
export declare function mergeManagedProviderConfig(config: GatewayConfig, saved: MachineProviderRecords): GatewayConfig;
export {};
