export interface ConditionalReadOptions {
    cacheKey: string;
    knownDigest?: string;
    cacheMaxAgeMs?: number;
    execute: () => Promise<string> | string;
}
export interface ConditionalReadResult {
    resultText: string;
    resultDigestSha256: string;
    resultBytes: number;
    resultChars: number;
    returnedChars: number;
    notModified: boolean;
    resultSuppressed: boolean;
    cacheHit: boolean;
    executionSkipped: boolean;
    cacheAgeMs: number | null;
    contentRetained: false;
}
export declare function sha256Text(text: string): string;
export declare function createConditionalReadCache({ maxEntries, maxCacheAgeMs }?: {
    maxEntries?: number;
    maxCacheAgeMs?: number;
}): {
    run: ({ cacheKey, knownDigest, cacheMaxAgeMs, execute }: ConditionalReadOptions) => Promise<ConditionalReadResult>;
    clear(): void;
    snapshot(): {
        digestAlgorithm: "sha256";
        contentRetained: false;
        maxEntries: number;
        maxCacheAgeMs: number;
        entries: number;
    };
};
