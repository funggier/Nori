export type SupportedProgram = "clipstudio" | "blender" | "unity" | "godot" | "roblox" | "monogame";
export interface ProgramProbe {
    name: string;
    path: string;
    commandLine: string;
}
export interface ProgramInspection {
    provider: SupportedProgram;
    processes: Array<{
        name: string;
        path: string;
    }>;
    installedExecutablePaths: string[];
    connectionCandidates: Array<Record<string, string | number>>;
    instructions: string;
}
export declare function parseProgramProbe(raw: string): ProgramProbe[];
export declare function chooseAutoDetectedSettings(provider: SupportedProgram, processes: ProgramProbe[], hints: {
    bridgePort?: number;
    knownProjectRoot?: string;
    installed?: boolean;
}): Record<string, string | number>;
export declare function inspectProgram(provider: SupportedProgram, hints?: {
    bridgePort?: number;
    knownProjectRoot?: string;
}): Promise<ProgramInspection>;
