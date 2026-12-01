import * as z from "zod/v4";
declare const toolPolicySchema: z.ZodDefault<z.ZodObject<{
    default: z.ZodDefault<z.ZodEnum<{
        allow: "allow";
        deny: "deny";
    }>>;
    allow: z.ZodOptional<z.ZodArray<z.ZodString>>;
    deny: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strip>>;
export declare const providerSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    transport: z.ZodLiteral<"stdio">;
    command: z.ZodString;
    args: z.ZodDefault<z.ZodArray<z.ZodString>>;
    cwd: z.ZodOptional<z.ZodString>;
    env: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
    enabled: z.ZodDefault<z.ZodBoolean>;
    timeoutMs: z.ZodDefault<z.ZodNumber>;
    toolPolicy: z.ZodDefault<z.ZodObject<{
        default: z.ZodDefault<z.ZodEnum<{
            allow: "allow";
            deny: "deny";
        }>>;
        allow: z.ZodOptional<z.ZodArray<z.ZodString>>;
        deny: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strip>>;
}, z.core.$strip>, z.ZodObject<{
    transport: z.ZodLiteral<"http">;
    url: z.ZodURL;
    headers: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
    enabled: z.ZodDefault<z.ZodBoolean>;
    timeoutMs: z.ZodDefault<z.ZodNumber>;
    toolPolicy: z.ZodDefault<z.ZodObject<{
        default: z.ZodDefault<z.ZodEnum<{
            allow: "allow";
            deny: "deny";
        }>>;
        allow: z.ZodOptional<z.ZodArray<z.ZodString>>;
        deny: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strip>>;
}, z.core.$strip>], "transport">;
declare const configSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    activeProfile: z.ZodOptional<z.ZodString>;
    profiles: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodObject<{
        providers: z.ZodArray<z.ZodString>;
    }, z.core.$strip>>>;
    providers: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodDiscriminatedUnion<[z.ZodObject<{
        transport: z.ZodLiteral<"stdio">;
        command: z.ZodString;
        args: z.ZodDefault<z.ZodArray<z.ZodString>>;
        cwd: z.ZodOptional<z.ZodString>;
        env: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
        enabled: z.ZodDefault<z.ZodBoolean>;
        timeoutMs: z.ZodDefault<z.ZodNumber>;
        toolPolicy: z.ZodDefault<z.ZodObject<{
            default: z.ZodDefault<z.ZodEnum<{
                allow: "allow";
                deny: "deny";
            }>>;
            allow: z.ZodOptional<z.ZodArray<z.ZodString>>;
            deny: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strip>>;
    }, z.core.$strip>, z.ZodObject<{
        transport: z.ZodLiteral<"http">;
        url: z.ZodURL;
        headers: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
        enabled: z.ZodDefault<z.ZodBoolean>;
        timeoutMs: z.ZodDefault<z.ZodNumber>;
        toolPolicy: z.ZodDefault<z.ZodObject<{
            default: z.ZodDefault<z.ZodEnum<{
                allow: "allow";
                deny: "deny";
            }>>;
            allow: z.ZodOptional<z.ZodArray<z.ZodString>>;
            deny: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strip>>;
    }, z.core.$strip>], "transport">>>;
    upstream: z.ZodDefault<z.ZodObject<{
        http: z.ZodDefault<z.ZodObject<{
            enabled: z.ZodDefault<z.ZodBoolean>;
            host: z.ZodDefault<z.ZodString>;
            port: z.ZodDefault<z.ZodNumber>;
            path: z.ZodDefault<z.ZodString>;
        }, z.core.$strip>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type ToolPolicy = z.infer<typeof toolPolicySchema>;
export type ProviderConfig = z.infer<typeof providerSchema>;
export type GatewayConfig = z.infer<typeof configSchema>;
export declare function parseGatewayConfig(input: unknown): GatewayConfig;
export declare function resolveEnvRefs(value: string, env?: NodeJS.ProcessEnv): string;
export declare function selectProviders(config: GatewayConfig, env?: NodeJS.ProcessEnv): Array<[string, ProviderConfig]>;
export declare function loadGatewayConfig(path: string, env?: NodeJS.ProcessEnv): Promise<GatewayConfig>;
export {};
