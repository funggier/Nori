import type { ProcessResult, ProcessSpec } from "./types.js";
export interface MonoGameServiceOptions {
    allowedRoot: string;
    dotnetPath?: string;
    runProcess?: (spec: ProcessSpec) => Promise<ProcessResult>;
    timeoutMs?: number;
    maxOutputBytes?: number;
}
export interface EnvironmentStatus {
    dotnetPath: string;
    dotnetVersion: string;
    monoGameTemplatesDetected: boolean;
    templatesOutput: string;
}
export interface ProjectPackageReference {
    id: string;
    version?: string;
}
export interface ProjectInfo {
    path: string;
    targetFrameworks: string[];
    packageReferences: ProjectPackageReference[];
}
export interface ProjectInspection {
    root: string;
    projects: ProjectInfo[];
}
export interface ContentInspection {
    mode: "content-builder" | "legacy-mgcb" | "none";
    contentProjects: string[];
    mgcbFiles: string[];
}
export interface CreateProjectInput {
    projectName: string;
    template: string;
    outputPath: string;
}
export declare class MonoGameService {
    private readonly allowedRoot;
    private readonly dotnetPath;
    private readonly runProcess;
    private readonly timeoutMs;
    private readonly maxOutputBytes;
    constructor(options: MonoGameServiceOptions);
    private process;
    environmentStatus(): Promise<EnvironmentStatus>;
    inspectProject(projectPath: string): Promise<ProjectInspection>;
    inspectContent(projectPath: string): Promise<ContentInspection>;
    private primaryProject;
    createProject(input: CreateProjectInput): Promise<ProcessResult>;
    buildProject(projectPath: string): Promise<ProcessResult>;
    runProject(projectPath: string): Promise<ProcessResult>;
    buildContent(projectPath: string): Promise<ProcessResult>;
}
