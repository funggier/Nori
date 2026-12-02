# Nori — Decision Log

Last updated: 2026-12-02 · Nori 0.11.0 Context Monitoring / Safe Session Handoff

## Confirmed project choices

- v0.11.0: Per-Session user-configured Ollama `num_ctx` is a requested target, NOT a verified model maximum. Show heuristic byte-based estimates separately from provider-reported per-call token counts; never claim exact context fullness.
- v0.11.0: Safe Session Handoff requires an explicit human confirmation and current source/Task revisions. Create a fresh Session and link the same Group Task Ledger plus a user-reviewed summary. Do not copy/replay prior approvals, running operations, historical tool results or messages; unresolved Action outcomes block handoff. Automatic rollover remains unimplemented.

- Local folder: `T:\Space\Projects\ProjectsAI\Nori`; repository `https://github.com/funggier/Nori` (initially private).
- **Nori itself must be portable and relocatable**; config, data, plugin folders and runtime are relative to its folder where feasible.
- **Ollama is only an external provider**, not included in the Nori program or its portable ZIP. It connects over configurable `NORI_OLLAMA_URL`. This is the first provider to implement and test.
- LConnect 1.3.2 MIT code was copied and adapted into `Plugins/LocalComputer/vendor/`, with visible Plugin name **Local Computer**; no runtime dependency on the original LConnect or its Tunnel/Credentials. Keep MIT attribution/LICENSE.
- Nori has `Start-Nori.cmd`, `Stop-Nori.cmd`, `Status-Nori.cmd` for folder-scoped process management; Stop does not touch Ollama.
- Minimal new Agent Core, model-agnostic through adapters; avoid inheriting an unnecessarily complex framework.
- SessionGroup-only chat UI similar to ChatGPT Projects; SessionGroup as parent directory, Sessions inside.
- API-first, Browser-first: no business logic exclusively inside UI; API server remains independent.
- Local Global Memory (preferences) separate from per-SessionGroup Understanding; external OngoingUnderstanding per Group and automatic continuity planned.
- One Unified Plugin System for Skill Only / Tool Only / Skill+Tools; find by metadata, inspect `skill.md`, then load chosen tool descriptions, check permissions and invoke (invocation planned).
- Model Picker in Chat per Session, switch models without losing Session history.
- Future providers considered: OpenAI API, OpenRouter, OpenCode and ChatGPT browser authentication; web auth needs feasibility/terms review.

## Implemented through 0.3.0

- Node.js HTTP Core, HTML/CSS/JS Web UI, Ollama adapter and SSE chat.
- Group + Session CRUD (create, list, rename via API), persistent history, manual local Understanding revision and summarization, Global Memory.
- Plugin discovery, documentation reading and metadata viewing are available even when the Plugin is disabled. Execution is gated by per-SessionGroup enablement and independently configurable Tool Permission: Ask Before Use (default) / Allow All (requires acknowledged risk). Manual Local Computer MCP calls and model-driven Chat Tool Calls use short-lived single-use tickets, Ask/Allow Permission and audit. Model tool calling is bounded to one user turn; long-running autonomous scheduling is not yet implemented.
- Build script for Windows-x64 portable ZIP including Node.js runtime.
- Localhost-only default because authentication is not built yet.

## Nori 0.4.0: imported Skill-only Plugins

- Copied original skill.md and 23 reference files for ThinkingCNX, ThinkingAR, ThinkingEVO, MakePortableProgram and MakeModularProgram into Nori/Plugins as Skill-only packages. No Tool access is added by their installation.
- Metadata and reference files readable even when disabled; Agent uses a Skill only when enabled in its SessionGroup (Skill-only default Enabled). File access restricted to explicitly declared references, no path traversal or symlinks outside Plugin.
- Imported guidance does not implement new model internals, automated software engineering or fully autonomous long-running tasks; the source content is kept as guidance with exact provenance.

## Nori 0.5.0: OngoingUnderstanding per-SessionGroup

- Copy actual MIT OngoingUnderstanding v0.2.0 SQLite Revision Store (not the nine-tool MCP stdio server) into Nori's portable Plugin; no runtime connection or credential to the separate OngoingUnderstanding installation.
- Data/SessionGroups/<gid>/OngoingUnderstanding/understanding.sqlite is the canonical versioned group memory; Global preferences remain Data/Global/memory.json. Legacy understanding.json is preserved and migrated non-destructively on meaningful use.
- Core API serves old Group Understanding UI and new full snapshot/revisions/verify interfaces. The system prompt loads per-group durable memory into every child Session; AI can record meaningful reported facts/decisions/next steps using optimistic concurrency when Tools are on, with Ask Before Use as the default Memory Write Permission and Allow All available per Group after risk acknowledgement. Disabled group Plugin neither bootstraps nor writes memory.
- Node.js 24+ portable runtime is mandatory for the copied upstream node:sqlite store. Do not claim upstream MCP archives/search tools or cloud memory synchronization exist within Nori.

## Session / SessionGroup deletion

- Support DELETE for individual Session (conversation/Checkpoint only) and entire SessionGroup (all Sessions, Plugin settings and dedicated SQLite OngoingUnderstanding database) after exact-name confirmation.
- Preserve other SessionGroups and Global Memory; reject deletion while active chat or group Understanding refresh is running. Close per-group SQLite handles before removing group data. No automatic undo/Recycle Bin; recommend backup before deleting valuable data.

## Nori 0.6.0: Creative Apps (copied VGate)

- User-facing Plugin renamed **Creative Apps**, based on a copied MIT VGate v0.1.5 MCP Runtime with six optional providers: Blender, Unity, Godot, Roblox Studio, MonoGame and CLIP STUDIO PAINT. Source VGate is not modified/launched at runtime. Bundle compiled gateway, production Node dependencies and docs; disable providers initially.
- User can tell Nori an executable or project path **inside normal Chat**, with no required path form. Agent uses progressive Plugin Discovery → skill.md → `creative_set_program_location` tool via Creative Apps Broker, single-use permission tickets and per-Group Ask Before Use/Allow All.
- Path must exist and be absolute. Godot project.godot folder, MonoGame project workspace, CLIPStudioPaint.exe can map into VGate settings; Blender/Unity/Roblox installation paths are local machine hints until their independent MCP bridges are ready. Never report a saved path as a connected editor.
- Machine-specific saved locations persist under Nori Data/Plugins/CreativeApps (portable folder relative), separate from per-SessionGroup authorization. No tunnel/credentials or original VGate configs are copied.

## Licensing decision — 2026-12-01

- Adopt **Apache-2.0** for Nori-owned Core, Web UI, Agent Runtime, adapters and project-owned Skill-only content, per owner approval; add canonical root `LICENSE` and `NOTICE` (Copyright 2026 funggier).
- Preserve MIT copyright and license text for copied LConnect, VGate and OngoingUnderstanding code, despite common ownership. Bundle exact Node.js runtime license and original npm package licenses; maintain `THIRD_PARTY_LICENSES.md` and reproducible dependency inventory under `docs/DEPENDENCY_LICENSES.md`.
- Update Portable ZIP build to include license files, original MIT notices, and Node.js runtime license. Avoid changing an already published release merely to relabel its historical contents; the new license is included in future distributions.

## Nori 0.7.0: Web Access prioritized before Durable Agent

- Web Access is a first-party Apache-2.0 Plugin with Search, Reader, optional portable Browser and Download. General search uses operator-configured SearXNG or Brave Search; without a provider the honest fallback is **Wikipedia article search only**, not general search.
- URL Reader and downloads only fetch public HTTP(S), recheck public DNS/redirects, pin the checked DNS lookup to Node HTTP sockets, limit bytes and timeout. Mozilla Readability+jsdom extracts source text, which remains untrusted webpage data.
- Browser uses Playwright Core, optional Chromium downloaded into Runtime/Browsers (portable), per-Group browser profile within Data, request interception and blocked WebSockets; **Browser DNS rebinding is not yet an OS-level guarantee**. All actions remain localhost-only.
- Web Access Plugin defaults Disabled per SessionGroup; after enabling, Search/Reader are read-only and do not prompt per call, while Browser navigation/interactions and downloads default Ask Before Use. Group can opt into Allow All after risk acknowledgement. Never execute downloaded files.
- Web Access was intentionally prioritized at the user's request ahead of Durable Agent Core; OngoingUnderstanding project memory records this decision.

## Nori v0.7.1: Web Browser egress hardening

- A per-Browser **authenticated loopback HTTP(S) Egress Proxy** checks DNS and pins the dialed public IP for HTTP requests and HTTPS CONNECT, blocking private/loopback/reserved addresses and mixed public/private DNS answers; browser URL intercept, WebSocket restrictions and Chromium network flags remain defense in depth.
- Proxy credentials are generated for the browser instance and are never returned through Chat Tool APIs. Browser/proxy lifetime follows SessionGroup and closes on normal Browser close/Core shutdown; the browser still lacks a true OS firewall/network sandbox.
- Tests include HTTP proxy credential/SSRF/IPv6/rebinding simulation and real Chromium opening example.com while failing to reach a local fixture, including JavaScript fetch. Search/Reader functionality and permissions remain unchanged.

## Nori v0.8.0: Durable Tasks Phase 1

- Introduce first-party `src/core/durable-tasks.js`: per-SessionGroup `Data/SessionGroups/<gid>/Tasks/<task-id>/task.json` with Atomic Writes, optimistic revisions, Goal/Steps/Summary/Last Answer and running/paused/needs_review lifecycle. Task data does not replace chat history or OngoingUnderstanding SQLite.
- A Task is explicitly created/selected by user through new Chat Tasks panel or Core API; it is passed to an existing Chat turn via `taskId`. It never runs in the background; another Session in the same Group can resume through another *user-initiated* Chat turn.
- Tool Actions under a Task are persisted **before** external Broker dispatch. Store SHA256 hash of Tool arguments, not Raw Args or Secrets. After Core restart, in-flight dispatched Actions become `uncertain` and block continuation until explicit evidence-based operator reconciliation. Awaiting approvals expire. Repeated identical side-effect Tool actions already confirmed succeeded in the same Task are blocked.
- Group deletion removes Tasks, Session deletion preserves Group Tasks. Existing per-Group Ask/Allow permissions remain authoritative. No change to non-Task Chat behavior.
- Automatic context-limit handoff, autonomous multi-turn task planning and OS-level isolation remain future work; report Phase 1 honestly rather than claiming an autonomous scheduler.

## Nori v0.9.0: AI Task Plan Proposal (Durable Agent Phase 2, increment 1)

- Selected Ollama model can propose **new** Task steps as JSON through a dedicated Core endpoint without Tool Calling or any autonomous action. Proposal includes model-written rationale and risks for review; the output is unverified guidance, not a completion report.
- Proposed plan is ephemeral and read-only until an explicit human confirms in Browser Tasks dialog. User may edit the proposed step titles; approved steps are appended as `pending`, never overwriting existing verified/in-progress steps or Tool Action Journal.
- A per-Group/Task, 10-minute single-use preview token and optimistic Task revision guard prevent silent stale or repeated application. Plan generation blocks SessionGroup deletion until the request finishes, with no Core restart/Tool replay.
- Current phase does **not** include background task execution, model-driven step completion, autonomous handoff, proof validation, OS isolation or non-Ollama Model Providers.

## Nori v0.10.0: Operator-attested Task Step Progress

- Store Task `progressEvents` append-only in Group Task JSON. API `GET/POST /api/groups/:gid/tasks/:tid/progress` supports progress summary and explicit status+evidence update with optimistic Task revision and optional references to succeeded Actions from the same Task. This is human-confirmed locally, not a security/authentication boundary or independently verified external execution.
- Task Step `verification` only exists after explicit operator attestation (20+ character evidence note for `verified`). Old manually marked `verified` steps remain valid legacy status but count separately as `legacyVerifiedWithoutAttestation`; the UI shows the distinction instead of inventing provenance.
- Never auto-mark steps verified from model output, Tool success or draft plans. Evidence metadata injected through a generic Task PATCH is ignored, unchanged uniquely named verified steps retain their evidence on normal edits, and renaming invalidates the association. No privileged access is granted through stored evidence.
- Continue toward model-driven progress suggestions and independent proof tools only after this operator-attested baseline; keep Group permissions/Tool journal rules intact.

## Still open

- Backend/framework evolution, SessionGroup synchronization with **external** OngoingUnderstanding MCP, autonomous handoff, reliable tool execution.
- Model capabilities, authentication/login and LAN policy, OS sandbox, backup/migration, GUI visual tests.
- Providers besides Ollama, finer-grained Group Plugin scopes, true OS isolation and long-running Agent workflows.

## Evidence policy

A passing integration test proves the tested API path only, **not** agent-level autonomy or successful tool use. The current MVP should not be described as the complete autonomous Agent originally envisioned.