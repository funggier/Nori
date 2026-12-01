export interface ClipStudioServiceOptions {
    exePath: string;
    helperPath: string;
    captureDir: string;
    powershellPath?: string;
    timeoutMs?: number;
    runHelper?: (action: string, args?: Record<string, string | number | boolean | undefined>, timeoutMs?: number) => Promise<Record<string, unknown>>;
}
export type CaptureResult = {
    mode: "file";
    metadata: Record<string, unknown>;
} | {
    mode: "inline";
    metadata: Record<string, unknown>;
    data: string;
    mimeType: "image/png";
};
export declare class ClipStudioService {
    private readonly exePath;
    private readonly helperPath;
    private readonly captureDir;
    private readonly powershellPath;
    private readonly timeoutMs;
    private readonly runHelperImpl;
    constructor(options: ClipStudioServiceOptions);
    private helper;
    applicationStatus(): Promise<Record<string, unknown>>;
    launch(): Promise<Record<string, unknown>>;
    focus(): Promise<Record<string, unknown>>;
    openFile(filePath: string): Promise<Record<string, unknown>>;
    save(): Promise<Record<string, unknown>>;
    undo(): Promise<Record<string, unknown>>;
    redo(): Promise<Record<string, unknown>>;
    keyPress(key: string): Promise<Record<string, unknown>>;
    shortcut(keys: string[]): Promise<Record<string, unknown>>;
    mouseClick(input: {
        x: number;
        y: number;
        button?: "left" | "right" | "middle";
        clicks?: number;
    }): Promise<Record<string, unknown>>;
    mouseScroll(input: {
        x: number;
        y: number;
        delta: number;
    }): Promise<Record<string, unknown>>;
    captureWindow(resultMode?: "file" | "inline", maxBytes?: number): Promise<CaptureResult>;
}
