export interface HelperInvocation {
    action: string;
    args?: Record<string, string | number | boolean | undefined>;
    timeoutMs?: number;
}
export declare function runClipStudioHelper(powershellPath: string, helperPath: string, invocation: HelperInvocation): Promise<Record<string, unknown>>;
