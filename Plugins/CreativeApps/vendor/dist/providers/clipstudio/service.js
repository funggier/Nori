import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { runClipStudioHelper } from "./helper.js";
export class ClipStudioService {
    exePath;
    helperPath;
    captureDir;
    powershellPath;
    timeoutMs;
    runHelperImpl;
    constructor(options) {
        this.exePath = options.exePath;
        this.helperPath = options.helperPath;
        this.captureDir = resolve(options.captureDir);
        this.powershellPath = options.powershellPath ?? "powershell.exe";
        this.timeoutMs = options.timeoutMs ?? 15000;
        this.runHelperImpl = options.runHelper ?? ((action, args, timeoutMs) => runClipStudioHelper(this.powershellPath, this.helperPath, {
            action,
            args,
            timeoutMs: timeoutMs ?? this.timeoutMs
        }));
    }
    helper(action, args = {}, timeoutMs = this.timeoutMs) {
        return this.runHelperImpl(action, { ExePath: this.exePath, ...args }, timeoutMs);
    }
    async applicationStatus() {
        return await this.helper("status");
    }
    async launch() {
        return await this.helper("launch", {}, 30000);
    }
    async focus() {
        return await this.helper("focus");
    }
    async openFile(filePath) {
        if (!isAbsolute(filePath))
            throw new Error("filePath must be absolute.");
        const info = await stat(filePath).catch(() => null);
        if (!info?.isFile())
            throw new Error("File does not exist: " + filePath);
        return await this.helper("open", { FilePath: filePath }, 30000);
    }
    async save() {
        return await this.shortcut(["CTRL", "S"]);
    }
    async undo() {
        return await this.shortcut(["CTRL", "Z"]);
    }
    async redo() {
        return await this.shortcut(["CTRL", "Y"]);
    }
    async keyPress(key) {
        return await this.helper("keys", { KeysJson: JSON.stringify([key]) });
    }
    async shortcut(keys) {
        if (keys.length < 1 || keys.length > 8)
            throw new Error("keys must contain between 1 and 8 entries.");
        return await this.helper("keys", { KeysJson: JSON.stringify(keys) });
    }
    async mouseClick(input) {
        return await this.helper("mouse-click", {
            MouseJson: JSON.stringify({
                x: input.x,
                y: input.y,
                button: input.button ?? "left",
                clicks: input.clicks ?? 1
            })
        });
    }
    async mouseScroll(input) {
        return await this.helper("mouse-scroll", {
            MouseJson: JSON.stringify(input)
        });
    }
    async captureWindow(resultMode = "file", maxBytes = 4_000_000) {
        if (!Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > 20_000_000) {
            throw new Error("maxBytes must be between 1024 and 20000000.");
        }
        await mkdir(this.captureDir, { recursive: true });
        const outputPath = join(this.captureDir, "clipstudio-" + Date.now() + ".png");
        const metadata = await this.helper("capture", { OutputPath: outputPath }, 30000);
        if (resultMode === "file")
            return { mode: "file", metadata };
        const data = await readFile(outputPath);
        if (data.byteLength > maxBytes) {
            throw new Error("Captured image exceeds maxBytes: " + data.byteLength + " > " + maxBytes);
        }
        const digest = createHash("sha256").update(data).digest("hex");
        return {
            mode: "inline",
            metadata: { ...metadata, sha256: digest, inlineBytes: data.byteLength },
            data: data.toString("base64"),
            mimeType: "image/png"
        };
    }
}
//# sourceMappingURL=service.js.map