import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { makeExistingPathGuard } from "./path-utils.mjs";
import { readScopedFile, readScopedText, resolveScopedRead, scopedReadTools } from "./scoped-filesystem.mjs";
import {readUtf8FileRange,verifyRangeTarget} from "./file-range.mjs";

function normalizeCompare(value) {
  const resolved = path.resolve(value).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isWithin(candidate, root) {
  const c = normalizeCompare(candidate);
  const r = normalizeCompare(root);
  return c === r || c.startsWith(r + path.sep.toLowerCase());
}

function makePathGuard(fullMachineAccess, allowedDirectories) {
  return function resolveAllowed(inputPath) {
    if (!inputPath || typeof inputPath !== "string") {
      throw new Error("A path is required.");
    }

    const resolved = path.resolve(inputPath);

    if (fullMachineAccess) {
      return resolved;
    }

    if (!allowedDirectories.some((root) => isWithin(resolved, root))) {
      throw new Error(`Access denied - path outside allowed directories: ${resolved}`);
    }

    return resolved;
  };
}

function textResult(text, isError = false) {
  return { content: [{ type: "text", text: String(text) }], ...(isError ? { isError: true } : {}) };
}

function filesystemError(error) {
  const result = textResult(error.message, true);
  if (typeof error.code === "string") result._meta = { noriFsError: error.code };
  return result;
}

const textSchema = {
  path: z.string().min(1),
  head: z.number().int().min(1).optional(),
  tail: z.number().int().min(1).optional(),
  startLine: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().describe("First line, 1-based inclusive; use with endLine"),
  endLine: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional().describe("Last line, 1-based inclusive; use with startLine"),
  max_chars: z.number().int().min(1).max(2000000).optional(),
};

async function readText({ path: inputPath, head, tail, startLine, endLine, max_chars = 200000 }, resolveAllowed, readTextFile, readScopedRange) {
  const rangeRequested=startLine!==undefined||endLine!==undefined;
  if(rangeRequested){
    if(head!==undefined||tail!==undefined||!Number.isSafeInteger(startLine)||!Number.isSafeInteger(endLine)||
        startLine<1||endLine<startLine||!Number.isSafeInteger(max_chars)||max_chars<1||max_chars>2000000)
      throw Object.assign(new Error("Provide an inclusive 1-based startLine and endLine range, without head/tail."),{code:"INVALID_TEXT_RANGE"});
    const options={path:path.resolve(inputPath),startLine,endLine,max_chars};
    let range;
    if(readScopedRange)range=await readScopedRange(inputPath,handle=>readUtf8FileRange(handle,options));
    else{
      const filePath=await resolveAllowed(inputPath);
      const handle=await fsp.open(filePath,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
      try{
        range=await readUtf8FileRange(handle,options);
        await verifyRangeTarget(handle,async()=>fsp.stat(await resolveAllowed(inputPath),{bigint:true}));
      }finally{await handle.close();}
    }
    return {content:[{type:"text",text:range.text}],structuredContent:range};
  }
  if (head && tail) throw new Error("Use either head or tail, not both.");
  const text = readTextFile ? await readTextFile(inputPath) : await fsp.readFile(await resolveAllowed(inputPath), "utf8");
  let selected = text;
  if (head) selected = text.split(/\r?\n/).slice(0, head).join("\n");
  if (tail) selected = text.split(/\r?\n/).slice(-tail).join("\n");
  if (selected.length > max_chars) {
    return textResult(selected.slice(0, max_chars) + `\n...[truncated at ${max_chars} chars]`);
  }
  return textResult(selected);
}

async function listDirectory({ path: inputPath, max_entries = 2000 }, resolveAllowed) {
  const dirPath = await resolveAllowed(inputPath);
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const shown = entries.slice(0, max_entries);
  const lines = shown.map((e) => `[${e.isDirectory() ? "DIR" : "FILE"}] ${e.name}`);
  if (entries.length > shown.length) lines.push(`...[truncated: ${shown.length}/${entries.length} entries]`);
  return {...textResult(lines.join("\n")),structuredContent:{contract:'nori.directory-list.v1',path:path.resolve(inputPath),entries:shown.map(e=>({name:e.name,kind:e.isDirectory()?'directory':e.isFile()?'file':e.isSymbolicLink()?'link':'other'})),total:entries.length,complete:shown.length===entries.length}};
}

async function getFileInfo({ path: inputPath }, resolveAllowed) {
  const filePath = await resolveAllowed(inputPath);
  const stat = await fsp.stat(filePath);
  return textResult(JSON.stringify({
    path: path.resolve(inputPath),
    type: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other",
    size: stat.size,
    created: stat.birthtime.toISOString(),
    modified: stat.mtime.toISOString(),
    accessed: stat.atime.toISOString(),
    mode: stat.mode,
  }, null, 2));
}

const boundedTools = {
  read_text_file: {
    description: "Read text with head/tail or an inclusive 1-based startLine/endLine range. Range returns raw UTF-8 text, line bounds, truncation metadata and observed SHA-256. Use narrower ranges for large files.",
    schema: textSchema, run: readText,
  },
  read_file: {
    description: "Deprecated compatibility alias of read_text_file; use read_text_file for new workflows.",
    schema: textSchema, run: readText,
  },
  list_directory: {
    description: "List files and directories in one directory with a bounded entry count.",
    schema: { path: z.string().min(1), max_entries: z.number().int().min(1).max(10000).optional() },
    run: listDirectory,
  },
  get_file_info: {
    description: "Return metadata for a file or directory.",
    schema: { path: z.string().min(1) }, run: getFileInfo,
  },
};

async function runBoundedTool(name, args, resolveAllowed, readTextFile, readScopedRange) {
  try {
    return await boundedTools[name].run(args, resolveAllowed, readTextFile, readScopedRange);
  } catch (error) {
    return filesystemError(error);
  }
}

// Called only by the Nori broker with an operator-approved, group-scoped root.
// Ordinary MCP invocations continue to use the configured LConnect path scope.
export async function invokeScopedFilesystemTool(name, args, root) {
  if (!scopedReadTools.includes(name)) return textResult("This tool cannot use a local path grant", true);
  const parsed = z.object(boundedTools[name].schema).safeParse(args);
  if (!parsed.success) return textResult("Invalid arguments for scoped filesystem tool", true);
  return runBoundedTool(name, parsed.data, (requested) => resolveScopedRead(requested, root),
    (requested) => readScopedText(requested, root),
    (requested,reader) => readScopedFile(requested,root,reader));
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function globToRegExp(pattern) {
  let out = "^";
  const normalized = pattern.replace(/\\/g, "/");
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];
    if (ch === "*" && next === "*") {
      out += ".*";
      i++;
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\.^$+{}()|[]".includes(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  out += "$";
  return new RegExp(out, process.platform === "win32" ? "i" : "");
}

function matchesAny(relativePath, patterns = []) {
  const p = relativePath.replace(/\\/g, "/");
  return patterns.some((pattern) => globToRegExp(pattern).test(p));
}

async function walk(root, excludePatterns, visitor, relative = "") {
  const current = relative ? path.join(root, relative) : root;
  const entries = await fsp.readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relative ? path.join(relative, entry.name) : entry.name;
    const relSlash = rel.replace(/\\/g, "/");
    if (matchesAny(relSlash, excludePatterns)) continue;
    const abs = path.join(root, rel);
    const keepGoing = await visitor(entry, abs, relSlash);
    if (keepGoing === false) return false;
    if (entry.isDirectory()) {
      const childKeepGoing = await walk(root, excludePatterns, visitor, rel);
      if (childKeepGoing === false) return false;
    }
  }
  return true;
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const table = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".svg": "image/svg+xml",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
    ".pdf": "application/pdf",
  };
  return table[ext] || "application/octet-stream";
}

export function registerFilesystemTools(server, config) {
  const resolveAllowed = makePathGuard(config.fullMachineAccess, config.allowedDirectories);
  const resolveExisting = makeExistingPathGuard(config);

  // Resolve the parent without following the final directory entry. Deleting
  // a link removes the link itself, while copying a link is refused.
  async function entryPath(inputPath) {
    const requested = resolveAllowed(inputPath);
    if (requested === path.parse(requested).root) throw new Error('A filesystem root cannot be a mutation target.');
    const parent = await resolveExisting(path.dirname(requested));
    const target = path.join(parent.real, path.basename(requested));
    if (!config.fullMachineAccess && config.allowedDirectories.some(root => normalizeCompare(requested) === normalizeCompare(root))) {
      throw new Error('The configured filesystem scope root cannot be a mutation target.');
    }
    return target;
  }

  server.tool("list_allowed_directories", "Returns the current LConnect filesystem access scope.", {}, async () =>
    textResult(
      config.fullMachineAccess
        ? "Full machine access: enabled\nFilesystem scope: every path accessible to the Windows account running LConnect."
        : "Full machine access: disabled\nAllowed directories:\n" + config.allowedDirectories.join("\n")
    )
  );

  function registerBoundedTool(name) {
    const tool = boundedTools[name];
    server.tool(name, tool.description, tool.schema, (args) => runBoundedTool(name, args,
      async (inputPath) => (await resolveExisting(inputPath)).real));
  }
  registerBoundedTool("read_text_file");
  registerBoundedTool("read_file");

  server.tool("read_multiple_files", "Read multiple text files in one call with per-file and total output bounds.", {
    paths: z.array(z.string().min(1)).min(1).max(100),
    max_chars_per_file: z.number().int().min(1).max(1000000).optional(),
    max_total_chars: z.number().int().min(1000).max(5000000).optional(),
  }, async ({ paths, max_chars_per_file = 100000, max_total_chars = 500000 }) => {
    const blocks = [];
    let used = 0;
    for (const inputPath of paths) {
      if (used >= max_total_chars) {
        blocks.push(`...[truncated: max_total_chars=${max_total_chars}]`);
        break;
      }
      try {
        const filePath = resolveAllowed(inputPath);
        const content = await fsp.readFile(filePath, "utf8");
        const clipped = content.length > max_chars_per_file
          ? content.slice(0, max_chars_per_file) + `\n...[truncated at ${max_chars_per_file} chars]`
          : content;
        const block = `${filePath}:\n${clipped}`;
        const remaining = max_total_chars - used;
        blocks.push(block.length > remaining ? block.slice(0, remaining) + "\n...[truncated total]" : block);
        used += Math.min(block.length, remaining);
      } catch (error) {
        const block = `${inputPath}:\nERROR: ${error.message}`;
        blocks.push(block.slice(0, Math.max(0, max_total_chars - used)));
        used += block.length;
      }
    }
    return textResult(blocks.join("\n\n---\n"));
  });

  server.tool("read_media_file", "Read an image/audio/other file as base64 content with an explicit byte bound.", {
    path: z.string().min(1),
    max_bytes: z.number().int().min(1).max(100000000).optional(),
  }, async ({ path: inputPath, max_bytes = 4000000 }) => {
    try {
      const filePath = resolveAllowed(inputPath);
      const stat = await fsp.stat(filePath);
      if (stat.size > max_bytes) {
        throw new Error(`Media file exceeds max_bytes (${stat.size} > ${max_bytes}).`);
      }
      const data = await fsp.readFile(filePath);
      const mimeType = mimeFor(filePath);
      const base64 = data.toString("base64");
      if (mimeType.startsWith("image/")) {
        return { content: [{ type: "image", data: base64, mimeType }] };
      }
      if (mimeType.startsWith("audio/")) {
        return { content: [{ type: "audio", data: base64, mimeType }] };
      }
      return {
        content: [{
          type: "resource",
          resource: { uri: pathToFileURL(filePath).href, mimeType, blob: base64 },
        }],
      };
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  server.tool("write_file", "Create or overwrite a UTF-8 text file. Creates missing parent directories automatically; separate create_directory is not necessary for a file.", {
    path: z.string().min(1),
    content: z.string(),
  }, async ({ path: inputPath, content }) => {
    try {
      const filePath = resolveAllowed(inputPath);
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      await fsp.writeFile(filePath, content, "utf8");
      return textResult(`Successfully wrote ${content.length} characters to ${filePath}`);
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  server.tool("edit_file", "Edit UTF-8 text in order. Use unique exact oldText including whitespace, or choose a 1-based occurrence among non-overlapping matches. Include an anchor for insertion, use empty newText for deletion. dryRun previews without writing. Pass beforeSha256 and targetSha256 from preview as expectedSha256 and expectedTargetSha256 to detect stale or changed edits and enable independent SHA-256 readback after a lost result. applied means bytes read back matched.", {
    path: z.string().min(1),
    edits: z.array(z.object({
      oldText: z.string().min(1),
      newText: z.string(),
      occurrence: z.number().int().positive().optional(),
    })).min(1),
    expectedSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    expectedTargetSha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional().describe("Optional targetSha256 returned by a preview; reject if the planned edit would produce different bytes."),
    dryRun: z.boolean().optional(),
  }, async ({ path: inputPath, edits, dryRun, expectedSha256, expectedTargetSha256 }) => {
    let attempted = false;
    const digest = data => createHash("sha256").update(data).digest("hex");
    const receipt = (status, fields, failed = false) => textResult(JSON.stringify({
      contract: "edit_file.v1", status, writeAttempted: attempted, ...fields
    }), failed);
    const reject = (code, message, fields = {}) =>
      receipt("rejected", { code, message, ...fields }, true);
    try {
      const { real } = await resolveExisting(inputPath);
      const bytes = await fsp.readFile(real);
      const beforeSha256 = digest(bytes);
      if (expectedSha256 !== undefined && expectedSha256.toLowerCase() !== beforeSha256)
        return reject("STALE_FILE", "File changed. Read the current target before editing.", { beforeSha256 });
      let after = bytes.toString("utf8");
      if (!Buffer.from(after).equals(bytes) || after.includes("\0"))
        return reject("INVALID_TEXT", "Expected UTF-8 text without NUL bytes.");
      const changes = [];
      for (const [i, edit] of edits.entries()) {
        const { oldText, newText, occurrence } = edit;
        if (!oldText) return reject("EMPTY_ANCHOR", "Include adjacent text for insertion.");
        let index = after.indexOf(oldText);
        if (occurrence === undefined && index >= 0 && after.indexOf(oldText, index + 1) >= 0)
          return reject("AMBIGUOUS_MATCH", "Include more surrounding text or specify occurrence.", { edit: i + 1 });
        for (let n = 1; index >= 0 && n < occurrence; n++)
          index = after.indexOf(oldText, index + oldText.length);
        if (index < 0) return reject("MATCH_NOT_FOUND", "Check occurrence, whitespace and line endings.", { edit: i + 1 });
        if (i < 8) changes.push({ edit: i + 1, line: after.slice(0,index).split("\n").length,
          removed: oldText.slice(0,120), added: newText.slice(0,120),
          clipped: oldText.length > 120 || newText.length > 120 });
        after = after.slice(0,index) + newText + after.slice(index + oldText.length);
      }
      const target = Buffer.from(after);
      const summary = { beforeSha256, targetSha256: digest(target), editCount: edits.length,
        changes, changesTruncated: changes.length < edits.length };
      if(expectedTargetSha256!==undefined&&expectedTargetSha256.toLowerCase()!==summary.targetSha256)
        return reject("TARGET_HASH_MISMATCH", "The edit does not produce the previewed target hash. Preview again before writing.", summary);
      if (dryRun) return receipt("preview", summary);
      if (target.equals(bytes)) return receipt("unchanged", summary);
      if (!(await fsp.readFile(real)).equals(bytes))
        return reject("STALE_FILE", "File changed during preparation. Read it again.");
      attempted = true;
      await fsp.writeFile(real, target);
      const observedSha256 = digest(await fsp.readFile(real));
      if (observedSha256 !== summary.targetSha256)
        return receipt("uncertain", { ...summary, observedSha256, code: "READBACK_MISMATCH" }, true);
      return receipt("applied", { ...summary, observedSha256 });
    } catch (error) {
      return receipt(attempted ? "uncertain" : "rejected",
        { code: error.code || "EDIT_ERROR", message: error.message }, true);
    }
  });

  server.tool("create_directory", "Create a directory recursively if needed.", {
    path: z.string().min(1),
  }, async ({ path: inputPath }) => {
    try {
      const dirPath = resolveAllowed(inputPath);
      await fsp.mkdir(dirPath, { recursive: true });
      return textResult(`Directory ready: ${dirPath}`);
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  registerBoundedTool("list_directory");

  server.tool("list_directory_with_sizes", "List directory entries with file sizes and a bounded entry count.", {
    path: z.string().min(1),
    sortBy: z.enum(["name", "size"]).optional(),
    max_entries: z.number().int().min(1).max(10000).optional(),
  }, async ({ path: inputPath, sortBy, max_entries = 2000 }) => {
    try {
      const dirPath = resolveAllowed(inputPath);
      const entries = await fsp.readdir(dirPath, { withFileTypes: true });
      const rows = await Promise.all(entries.map(async (entry) => {
        const abs = path.join(dirPath, entry.name);
        const stat = await fsp.stat(abs);
        return { entry, size: entry.isDirectory() ? 0 : stat.size };
      }));
      rows.sort((a, b) => sortBy === "size"
        ? b.size - a.size || a.entry.name.localeCompare(b.entry.name)
        : a.entry.name.localeCompare(b.entry.name));
      const shown = rows.slice(0, max_entries);
      let total = 0;
      const lines = shown.map(({ entry, size }) => {
        total += size;
        return `[${entry.isDirectory() ? "DIR" : "FILE"}] ${entry.name}${entry.isDirectory() ? "" : "  " + formatBytes(size)}`;
      });
      if (rows.length > shown.length) lines.push(`...[truncated: ${shown.length}/${rows.length} entries]`);
      lines.push("", `Shown: ${shown.length} of ${rows.length} entries`, `Combined shown file size: ${formatBytes(total)}`);
      return textResult(lines.join("\n"));
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  server.tool("directory_tree", "Return a recursive JSON directory tree with a hard entry bound.", {
    path: z.string().min(1),
    excludePatterns: z.array(z.string()).optional(),
    max_entries: z.number().int().min(1).max(50000).optional(),
  }, async ({ path: inputPath, excludePatterns, max_entries = 5000 }) => {
    try {
      const root = resolveAllowed(inputPath);
      let visited = 0;
      async function build(dir, rel = "") {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        const result = [];
        for (const entry of entries) {
          const childRel = rel ? `${rel}/${entry.name}` : entry.name;
          if (matchesAny(childRel, excludePatterns || [])) continue;
          visited += 1;
          if (visited > max_entries) {
            throw new Error(`Directory tree exceeds max_entries=${max_entries}; narrow the path or exclusions.`);
          }
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            result.push({ name: entry.name, type: "directory", children: await build(abs, childRel) });
          } else {
            result.push({ name: entry.name, type: "file" });
          }
        }
        return result;
      }
      return textResult(JSON.stringify(await build(root), null, 2));
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  server.tool("move_file", "Move or rename a file or directory.", {
    source: z.string().min(1),
    destination: z.string().min(1),
  }, async ({ source, destination }) => {
    try {
      const src = resolveAllowed(source);
      const dst = resolveAllowed(destination);
      if (fs.existsSync(dst)) throw new Error(`Destination already exists: ${dst}`);
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.rename(src, dst);
      return textResult(`Moved ${src} -> ${dst}`);
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  server.tool('copy_path', 'Copy one regular file or directory to an exact new path. The parent must exist. Set recursive=true for directories. Existing destinations and symbolic links are refused.', {
    source: z.string().min(1),
    destination: z.string().min(1),
    recursive: z.boolean().optional(),
  }, async ({ source, destination, recursive = false }) => {
    let target, copyingDirectory = false;
    try {
      const sourceEntry = await entryPath(source);
      const stat = await fsp.lstat(sourceEntry);
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('The source must be a regular file or directory.');
      target = await entryPath(destination);
      if (stat.isFile()) {
        await fsp.copyFile(sourceEntry, target, fs.constants.COPYFILE_EXCL);
      } else {
        if (!recursive) throw new Error('Set recursive=true to copy this directory.');
        if (isWithin(target, sourceEntry)) throw new Error('A directory cannot be copied into itself.');
        copyingDirectory = true;
        await fsp.cp(sourceEntry, target, {
          recursive: true, force: false, errorOnExist: true,
          async filter(item) {
            const entry = await fsp.lstat(item);
            if (!entry.isFile() && !entry.isDirectory()) throw new Error('Unsupported entry in source tree: '+item);
            await resolveExisting(item);
            return true;
          },
        });
      }
      const copied = await fsp.lstat(target);
      if (stat.isFile() && (!copied.isFile() || copied.size !== stat.size)) throw new Error('Copied file size verification failed. Inspect the destination.');
      return textResult(JSON.stringify({source:sourceEntry,destination:target,type:stat.isFile()?'file':'directory',...(stat.isFile()?{size:copied.size}:{})}));
    } catch (error) {
      if (copyingDirectory) error.message += `\nA partial destination may exist at ${target}. Inspect it before retrying.`;
      return filesystemError(error);
    }
  });

  server.tool('delete_path', 'Permanently delete one exact file, link, or empty directory. Set recursive=true only when deleting the contents of a nonempty directory was requested.', {
    path: z.string().min(1),
    recursive: z.boolean().optional(),
  }, async ({ path: inputPath, recursive = false }) => {
    try {
      const target = await entryPath(inputPath);
      const stat = await fsp.lstat(target);
      if (!stat.isDirectory()) await fsp.unlink(target);
      else if (!recursive) await fsp.rmdir(target);
      else await fsp.rm(target, {recursive:true});
      try {
        await fsp.lstat(target);
        throw new Error('Deletion could not be verified because the path still exists.');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return textResult(JSON.stringify({path:target,removed:true,type:stat.isDirectory()?'directory':stat.isSymbolicLink()?'link':'file'}));
    } catch (error) {
      return filesystemError(error);
    }
  });

  server.tool("search_files", "Recursively search for files/directories using glob-style patterns with hard traversal, depth, time and output bounds.", {
    path: z.string().min(1),
    pattern: z.string().min(1),
    excludePatterns: z.array(z.string()).optional(),
    max_matches: z.number().int().min(1).max(10000).optional(),
    max_entries: z.number().int().min(1).max(200000).optional(),
    max_depth: z.number().int().min(0).max(256).optional(),
    timeout_ms: z.number().int().min(100).max(60000).optional(),
    max_output_chars: z.number().int().min(1000).max(500000).optional(),
  }, async ({
    path: inputPath,
    pattern,
    excludePatterns,
    max_matches = 1000,
    max_entries = 20000,
    max_depth = 64,
    timeout_ms = 10000,
    max_output_chars = 120000,
  }) => {
    try {
      const root = resolveAllowed(inputPath);
      const regex = globToRegExp(pattern);
      const excludes = excludePatterns || [];
      const found = [];
      const stack = [{ abs: root, rel: "", depth: 0 }];
      const startedAt = Date.now();
      let scannedEntries = 0;
      let depthLimited = false;
      let truncatedReason = null;

      while (stack.length && !truncatedReason) {
        if (Date.now() - startedAt >= timeout_ms) {
          truncatedReason = `timeout_ms=${timeout_ms}`;
          break;
        }

        const current = stack.pop();
        const entries = await fsp.readdir(current.abs, { withFileTypes: true });
        entries.sort((a, b) => b.name.localeCompare(a.name));

        for (const entry of entries) {
          scannedEntries += 1;
          if (scannedEntries > max_entries) {
            truncatedReason = `max_entries=${max_entries}`;
            break;
          }
          if (Date.now() - startedAt >= timeout_ms) {
            truncatedReason = `timeout_ms=${timeout_ms}`;
            break;
          }

          const rel = current.rel ? `${current.rel}/${entry.name}` : entry.name;
          if (matchesAny(rel, excludes)) continue;
          const abs = path.join(current.abs, entry.name);

          if (regex.test(rel)) {
            found.push(abs);
            if (found.length >= max_matches) {
              truncatedReason = `max_matches=${max_matches}`;
              break;
            }
          }

          if (entry.isDirectory()) {
            if (current.depth >= max_depth) {
              depthLimited = true;
            } else {
              stack.push({ abs, rel, depth: current.depth + 1 });
            }
          }
        }
      }

      const notes = [];
      if (truncatedReason) notes.push(`truncated: ${truncatedReason}`);
      if (depthLimited) notes.push(`depth_limited: max_depth=${max_depth}`);
      notes.push(`scanned_entries=${Math.min(scannedEntries, max_entries)}`);
      notes.push(`elapsed_ms=${Date.now() - startedAt}`);

      let output = found.length ? found.join("\n") : "No matches found.";
      if (truncatedReason || depthLimited) {
        output += `\n...[search bounded: ${notes.join(", ")}]`;
      }
      if (output.length > max_output_chars) {
        output = output.slice(0, max_output_chars) +
          `\n...[truncated at max_output_chars=${max_output_chars}]`;
      }
      return textResult(output);
    } catch (error) {
      return textResult(error.message, true);
    }
  });

  registerBoundedTool("get_file_info");
}
