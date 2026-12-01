import { readFile, readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { resolveAllowedPath } from "./paths.js";
import { runBoundedProcess } from "./process.js";
async function walkFiles(root) {
    const out = [];
    async function visit(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === "bin" || entry.name === "obj" || entry.name === ".git")
                    continue;
                await visit(full);
            }
            else if (entry.isFile())
                out.push(full);
        }
    }
    await visit(root);
    return out;
}
function parseTargetFrameworks(xml) {
    const values = [];
    for (const tag of ["TargetFramework", "TargetFrameworks"]) {
        const re = new RegExp("<" + tag + ">([^<]+)</" + tag + ">", "gi");
        for (const match of xml.matchAll(re)) {
            for (const value of (match[1] ?? "").split(";")) {
                const trimmed = value.trim();
                if (trimmed && !values.includes(trimmed))
                    values.push(trimmed);
            }
        }
    }
    return values;
}
function parsePackages(xml) {
    const refs = [];
    const tagRe = /<PackageReference\b([^>]*?)(?:\/>|>.*?<\/PackageReference>)/gis;
    for (const match of xml.matchAll(tagRe)) {
        const attrs = match[1] ?? "";
        const id = /\bInclude\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
        const version = /\bVersion\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
        if (id)
            refs.push({ id, version });
    }
    return refs;
}
export class MonoGameService {
    allowedRoot;
    dotnetPath;
    runProcess;
    timeoutMs;
    maxOutputBytes;
    constructor(options) {
        this.allowedRoot = resolveAllowedPath(options.allowedRoot, options.allowedRoot);
        this.dotnetPath = options.dotnetPath ?? "dotnet";
        this.runProcess = options.runProcess ?? runBoundedProcess;
        this.timeoutMs = options.timeoutMs ?? 120000;
        this.maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
    }
    process(args, cwd = this.allowedRoot) {
        return this.runProcess({
            command: this.dotnetPath,
            args,
            cwd,
            timeoutMs: this.timeoutMs,
            maxOutputBytes: this.maxOutputBytes
        });
    }
    async environmentStatus() {
        const version = await this.process(["--version"]);
        if (version.exitCode !== 0 || version.timedOut)
            throw new Error("dotnet --version failed: " + version.stderr);
        const templates = await this.process(["new", "list"]);
        if (templates.exitCode !== 0 || templates.timedOut)
            throw new Error("dotnet new list failed: " + templates.stderr);
        return {
            dotnetPath: this.dotnetPath,
            dotnetVersion: version.stdout.trim(),
            monoGameTemplatesDetected: /MonoGame|\bmg[a-z0-9]+\b/i.test(templates.stdout),
            templatesOutput: templates.stdout
        };
    }
    async inspectProject(projectPath) {
        const root = resolveAllowedPath(this.allowedRoot, projectPath);
        const info = await stat(root).catch(() => null);
        if (!info?.isDirectory())
            throw new Error("MonoGame project directory does not exist: " + root);
        const files = await walkFiles(root);
        const projects = [];
        for (const file of files.filter((value) => extname(value).toLowerCase() === ".csproj")) {
            const xml = await readFile(file, "utf8");
            projects.push({
                path: file,
                targetFrameworks: parseTargetFrameworks(xml),
                packageReferences: parsePackages(xml)
            });
        }
        if (projects.length === 0)
            throw new Error("No .csproj project files found under MonoGame project: " + root);
        return { root, projects };
    }
    async inspectContent(projectPath) {
        const project = await this.inspectProject(projectPath);
        const files = await walkFiles(project.root);
        const mgcbFiles = files.filter((value) => extname(value).toLowerCase() === ".mgcb");
        const contentProjects = [];
        for (const candidate of project.projects) {
            const xml = await readFile(candidate.path, "utf8");
            const hasPipeline = /MonoGame\.Framework\.Content\.Pipeline/i.test(xml);
            const hasTargets = files.some((value) => basename(value).toLowerCase() === "buildcontent.targets" &&
                dirname(value).toLowerCase() === dirname(candidate.path).toLowerCase());
            if (hasPipeline || hasTargets)
                contentProjects.push(candidate.path);
        }
        return {
            mode: contentProjects.length ? "content-builder" : mgcbFiles.length ? "legacy-mgcb" : "none",
            contentProjects,
            mgcbFiles
        };
    }
    async primaryProject(projectPath) {
        const inspected = await this.inspectProject(projectPath);
        const runnable = inspected.projects.filter((p) => !p.packageReferences.some((pkg) => pkg.id === "MonoGame.Framework.Content.Pipeline"));
        const desktopGl = runnable.find((p) => /\.DesktopGL\.csproj$/i.test(p.path) ||
            p.packageReferences.some((pkg) => pkg.id === "MonoGame.Framework.DesktopGL"));
        return (desktopGl ?? runnable[0] ?? inspected.projects[0]).path;
    }
    async createProject(input) {
        if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(input.projectName))
            throw new Error("Invalid MonoGame project name.");
        if (!/^mg[a-z0-9]+$/i.test(input.template))
            throw new Error("Invalid MonoGame template name.");
        const output = resolveAllowedPath(this.allowedRoot, input.outputPath);
        return await this.process(["new", input.template, "-n", input.projectName, "-o", output]);
    }
    async buildProject(projectPath) {
        const project = await this.primaryProject(projectPath);
        return await this.process(["build", project], dirname(project));
    }
    async runProject(projectPath) {
        const project = await this.primaryProject(projectPath);
        return await this.process(["run", "--project", project], dirname(project));
    }
    async buildContent(projectPath) {
        const inspected = await this.inspectContent(projectPath);
        if (inspected.mode === "content-builder") {
            const project = await this.primaryProject(projectPath);
            return await this.process(["build", project], dirname(project));
        }
        if (inspected.mode === "legacy-mgcb") {
            const mgcb = inspected.mgcbFiles[0];
            return await this.process(["mgcb", mgcb], dirname(mgcb));
        }
        throw new Error("No MonoGame Content Builder or legacy MGCB configuration found.");
    }
}
//# sourceMappingURL=service.js.map