# Nori 🍙

**Nori** is a portable/relocatable, API-first, model-agnostic AI Agent workspace built around **SessionGroups**. **Connect to Ollama for local models or to OpenRouter, OpenCode and ChatGPT for hosted models.**

## Model providers

Use **Settings** in the sidebar to configure the Ollama address or enter an OpenRouter or OpenCode Console API key. Select the provider beside the model list in Chat, then choose a model. Use **Test connection** in Settings to verify a saved connection. For ChatGPT, open **Settings → ChatGPT → Continue with ChatGPT** in a browser on the Nori host. Approve use of your ChatGPT plan, then choose **ChatGPT** and a model in Chat.

Current Model capability and provider-neutral Tool discovery semantics are documented in [Tool Capability & Discovery (Thai)](docs/TOOL_CAPABILITY_AND_DISCOVERY_TH.md). Hosted model providers receive the prompt, relevant Workspace context and any tool results passed to the selected model. Usage may incur charges. Ordinary hosted chat does not trigger a second model call for background summaries. NoriCortex manages memory internally; memory records are read-only for the operator. In Understanding Core, automatic execution continuation uses available native usage and a known effective context budget (including an explicit Ollama request or provider runtime/model-catalog window), or a model-requested checkpoint, without creating a new Session. Legacy rollover is retained for compatibility. The API key is kept in the local Data directory and is not returned to the browser after saving. A fallback key may be configured in [Local.example.cmd](Config/Local.example.cmd).

OpenCode lists Console models from its authenticated inference catalog. The Workspace catalog supplies entitled Go models and connected providers. Workspace connections use their OpenCode gateway and the Chat Completions or Responses protocol listed in the catalog. The connection test checks the key and model list without requesting generation. The Nori model picker skips app-only free models that the OpenCode API cannot run.

## External Intelligence

The experimental **ChatGPT-MCP External Intelligence bridge** exposes a separate Streamable HTTP MCP endpoint so ChatGPT can operate Nori Core directly without invoking a Nori model for the external Session itself. A scoped external root can explicitly delegate work to a native child using its selected provider; the external inbox and response do not invoke native inference. It remains isolated from ChatGPT Model Providers and Plugins, and is disabled by default. Configure the OpenAI Secure MCP Tunnel in **Settings → ChatGPT-MCP Tunnel**: save or replace Tunnel ID, Runtime API Key and Organization ID, clear credentials, and start/stop the tunnel while viewing its live process status. The API key is protected with Windows DPAPI CurrentUser. See the [Thai MCP implementation guide](docs/CHATGPT_MCP_PROVIDER_TH.md) and [Secure MCP Tunnel settings guide](docs/CHATGPT_MCP_TUNNEL_TH.md).

## License

**Nori Core and project-owned content: Apache License, Version 2.0** — [LICENSE](LICENSE), [NOTICE](NOTICE).

Copied MIT components retain their original licenses: Local Computer (LConnect), Creative Apps (VGate), and OngoingUnderstanding. Bundled Node.js and npm dependencies keep their own licenses, documented in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) and [docs/DEPENDENCY_LICENSES.md](docs/DEPENDENCY_LICENSES.md). See [คำอธิบาย License ภาษาไทย](docs/LICENSING_TH.md). The repository is public; bundled components retain their own licenses.

## Status — v0.47.33 (Windows x64)

Start locally with `Start-Nori.cmd`. For a trusted LAN setup, configure your own address, port and password; the retired `Start-Nori-8898.cmd` is not included. See [Config and LAN Guide (Thai)](docs/CONFIG_TH.md). For safe shutdown before moving or deleting the Portable folder, run `Stop-Nori.cmd` and wait for `STOPPED successfully`. See [Portable Shutdown Guide (Thai)](docs/PORTABLE_SHUTDOWN_TH.md).

- **v0.47.33 (Typhoon Runtime & workspace modes)** Adds separately selectable LiveTalk STS, STT + TTS, LiveAgent and MCP modes, Typhoon Runtime status/model residency API control, shared TTS settings, grouped Settings and NoteScript ProjectFile management. No new model weights or external runtime binaries are bundled. [Thai release notes](docs/RELEASE_NOTES_v0.47.33_TH.md).
- **v0.47.32 (LiveTalk and LiveAgent)** Adds mode-first switching from ChatGPT-MCP, optional native speech-to-speech using an independently running loopback llama.cpp server, one-model LiveAgent with the existing Unified Core and tool broker, shared speech model residency, and capability metadata fixes. Native audio models are not bundled; the experimentally verified LFM3-Audio-2B model speaks English (Thai not verified). [Thai release notes](docs/RELEASE_NOTES_v0.47.32_TH.md).
- **v0.47.31 (Native ONNX dictation)** Adds typed, local-only whole-utterance Thai speech recognition adapters for VISAI OpenSpeech Flash, Pathumma FastConformer RNN-T and Typhoon ASR (offline export). No third-party Python worker is needed; streaming Live Voice remains a separate capability. [Thai release notes](docs/RELEASE_NOTES_v0.47.31_TH.md).
- **v0.47.30 (Live Voice)** Continuous local streaming speech recognition and speech output in native two/three-model Main Chat; same Core, ordered final input, interrupt spoken replies without stopping work, independent voice settings. VISAI streaming CPU model tested with Thai speech and real browser audio. [Thai guide](docs/LIVE_VOICE_TH.md) · [Thai release notes](docs/RELEASE_NOTES_v0.47.30_TH.md).
- **v0.47.29 (Role Continuity & Local Runtime Models)** Ordered role handoffs, runtime-grounded direct answers, recoverable work, independent role resource controls, a unified local model manager and precise Read Aloud tuning. [Thai release notes](docs/RELEASE_NOTES_v0.47.29_TH.md).
- **v0.47.28 (Pinned portable Node/npm)** Complete matching Node.js/npm runtime with isolated process and workspace environments. [Thai release notes](docs/RELEASE_NOTES_v0.47.28_TH.md).
- **v0.47.27 (NoteScript Play)** Original NoteScript v0.4.3 piano, Markdown playback, and CreativeApps deterministic music tools. [Thai release notes](docs/RELEASE_NOTES_v0.47.27_TH.md).
- **v0.47.26 (Read Aloud and model residency)** Optional server-side streaming speech, LocalPython TTS packages and independent STT/TTS model residency. [Thai release notes](docs/RELEASE_NOTES_v0.47.26_TH.md).
- **v0.47.25 (Local model packages)** Separate LocalPython and LocalONNX model installation, rights and digest review, portable runtime and user-provided models. [Thai release notes](docs/RELEASE_NOTES_v0.47.25_TH.md).
- **v0.47.24 (Voice Input, LocalONNX & Reasoning Effort)** Adds optional dictation, native ONNX CPU, explicit role Effort and trusted LAN HTTPS. [Thai release notes](docs/RELEASE_NOTES_v0.47.24_TH.md).
- **v0.47.23 (Unity Standard User Startup)** Adds the project-bound Unity open tool through the non-elevated desktop shell, safe Administrator and Scene Backup recovery, and retains Safe Mode. [Thai release notes](docs/RELEASE_NOTES_v0.47.23_TH.md).
- **v0.47.22 (Persistent Role Configuration)** Uses the Chat Provider / Model for all work in Unified and Conversation in both split modes. Remembers Supervisor and Worker presets across mode switches and restarts; the Supervisor model is shared across two/three-role modes. [Thai release notes](docs/RELEASE_NOTES_v0.47.22_TH.md).
- **v0.47.21 (Supervisor-led Roles and Provider Images)** Supervisor coordinates live Understanding, Working/SubAgent assignments, tool receipts and reports; native provider image capability saves verified reusable artifacts, with explicit provider limits and cost permission; ChatGPT plan image calls rejected in real Luna/Sol tests, OpenRouter/OpenCode contract fixtures passed. [Thai release notes](docs/RELEASE_NOTES_v0.47.21_TH.md).
- **v0.47.20 (Optional Ollama Model Residency Limit)** Adds explicit maximum-loaded-model On/Off launchers; no default cap or runtime behavior change. [Thai release notes](docs/RELEASE_NOTES_v0.47.20_TH.md).
- **v0.47.19 (Role-based Text Execution & Ollama Parallel)** Configurable Conversation/Understanding/Working roles with durable sealed event cursor, asynchronous Core Working, live reports, global defaults and independent Group settings; native Ollama same-model parallel limit plus verified start/restart/stop utilities. Voice deferred. [Thai release notes](docs/RELEASE_NOTES_v0.47.19_TH.md).
- **v0.47.18 (Native Creative & Document Engine)** Native background Krita drawing with verified PNG/ORA/KRA/PSD and original SVG layers; Nori revision-bound code/text editing and direct typed schemas; separate explicit Main/Subagent generation scheduler labels. [Thai release notes](docs/RELEASE_NOTES_v0.47.18_TH.md).
- **v0.47.17 (Live Application Recovery)** Project-bound native dialog observation and Safe Mode recovery without global input; exact-window LocalComputer read-only alert inspection; scoped external Main live observations during native child work; direct Core tool schema lookup without downstream discovery. [Thai release notes](docs/RELEASE_NOTES_v0.47.17_TH.md).
- **v0.47.16 (Unity Editor Readiness)** Project-local editor-only refresh/compilation bridge, exact request receipts with domain reload and compiler diagnostics. [Thai release notes](docs/RELEASE_NOTES_v0.47.16_TH.md).
- **v0.47.15 (Session Group Notifications)** Durable Core-owned Subagent lifecycle events, typed quota errors, NoriWorking group notifications, bounded Main context and read-only MCP cursor. [Thai release notes](docs/RELEASE_NOTES_v0.47.15_TH.md).
- **v0.47.14 (Reliable & Efficient Result Transport)** External 24K adaptive result pages with bounded escaped wire size; exact source shell tail/stream evidence and native 6K context protection. [Thai release notes](docs/RELEASE_NOTES_v0.47.14_TH.md).
- **v0.47.13 (Tool Gateway Reliability)** Explicit downstream failure status, parseable bounded tool results with Session-scoped paging, typed argument size and pre-dispatch busy diagnostics. [Thai release notes](docs/RELEASE_NOTES_v0.47.13_TH.md).
- **v0.47.12 (Adaptive Working Plan & Scientific Work Framework)** Proportionate, general evidence-driven work across domains; optional composable profiles, revisioned per-Session plan with a read-only Cortex view, retained across Context handoffs alongside actual receipts. [Thai release notes](docs/RELEASE_NOTES_v0.47.12_TH.md).
- **v0.47.11 (Workspace Resource Map & Context Renewal Telemetry)** Core retains bounded receipt-linked file and directory observations, supplies them to semantic Context handoff and renewed execution, supports on-demand scoped map lookup, and shows the actual renewal gate and native Context usage in compact horizontal panels. [Thai release notes](docs/RELEASE_NOTES_v0.47.11_TH.md).
- **v0.47.10 (Live Input Understanding and Unified Inspector)** Semantic live user input interrupts an outdated generation, preserves settled tool receipts, supports discussion and safe pause, and keeps Understanding in the same resizable Cortex inspector with responsive Context readouts. [Thai release notes](docs/RELEASE_NOTES_v0.47.10_TH.md).
- **v0.47.9 (Native Tool Knowledge and Early Context Renewal)** Direct live typed tool schemas, learned tool knowledge recalled first, configurable Context threshold, durable semantic handoff, and clear native versus estimated usage. [Thai release notes](docs/RELEASE_NOTES_v0.47.9_TH.md).
- **v0.47.8 (Goal Continuity and Productive Tool Recovery)** Durable model-directed scheduled continuation, progress-aware tool discovery and repeated-read recovery, paused Ticket reconciliation and independent Group deletion. [Thai release notes](docs/RELEASE_NOTES_v0.47.8_TH.md).
- **v0.47.7 (NoriWorking and Independent Navigation)** Independently resizable NoriWorking and NoriCortex docks, unconstrained read/navigation during admitted model work, provider/model-aware queueing, unified generation metrics cards, compact response total, and a new silver Nori wordmark. [Thai release notes](docs/RELEASE_NOTES_v0.47.7_TH.md).
- **v0.47.6 (Adaptive Tool Context and Model Rounds)** The model can request the complete tool schema when needed; ordinary conversation keeps a lightweight tool-context loader. Model Thinking and auxiliary phases are displayed separately by round. [Thai release notes](docs/RELEASE_NOTES_v0.47.6_TH.md).
- **v0.47.5 (NoriComputer Live Browser Window)** Native Chromium window streaming and independent virtual cursor, scoped operator input, verified active native tab, and explicit headless preview mode. [Thai release notes](docs/RELEASE_NOTES_v0.47.5_TH.md).
- **v0.47.4 (Context Efficiency)** Compact Core guidance and native schemas for small effective context windows, exact-schema lookup and complete catalog paging, measured renewal estimates, and child assignment admission review. Tool authority and validation remain unchanged. [Thai release notes](docs/RELEASE_NOTES_v0.47.4_TH.md).
- **v0.47.3 (NoriComputer)** Live Group browser inspector uses the same WebAccess Chromium tab/profile as Agent tools. Explicit Take control / Return control, exclusive lease, stale action and frame rejection, typed blocked outcomes shared across native and MCP. Closing Inspector does not stop Browser; Stop-Nori owns the lifecycle. [Thai NoriComputer guide](docs/NORI_COMPUTER_TH.md), [Thai release notes](docs/RELEASE_NOTES_v0.47.3_TH.md).
- **v0.47.2 (Execution Workspace and continuity)** Core-managed portable Python/Node/PowerShell script workspace, per-Session scratch and Group shared data, exact execution receipts, Windows Job Object process ownership, and a common read-only NoriCortex continuity dossier for native models and ChatGPT-MCP. Sidebar is wider; Plugin Default is in Settings only. [Thai release notes](docs/RELEASE_NOTES_v0.47.2_TH.md).
- **v0.47.1 (Workspace Navigation)** Group and Subagent actions move to Sidebar overflow menus; Settings and Plugins have a full workspace surface, with resizable/expandable Files and NoriCortex Inspector. Sidebar shows observed queue/turn states and effective model, while active Chat remains Core-owned. ChatGPT-MCP is a Main-only external controller; Subagents always use a native model, and automatic Context continuation is Core-managed, not a user toggle. [Thai release notes](docs/RELEASE_NOTES_v0.47.1_TH.md) · [Navigation design](docs/NORI_WORKSPACE_NAVIGATION_TH.md).
- **v0.47.0 (NoriCortex)** Main Chat is the SessionGroup root; independent persistent Child/Subagent Sessions retain their own Context, Understanding and runtime state. Single mode inherits the Main model/channel; Parallel supports a provider/model catalog and bounded physical generation pools. NoriCortex owns Understanding, Knowledge, profile history and Tool Experience with read-only inspection; EpiWeave and OngoingUnderstanding are Core services, not optional user-configured plugins. Root and external ChatGPT-MCP root can create, start, steer, wait, inspect, pause and stop children. Logical work continues independently of browser views; default physical generation is serial, optionally configure provider pools. ChatGPT-MCP-selected Sessions have a durable human input/attachment inbox and visible external responses. Existing Groups retain their data; use Group Settings to activate Main and child semantics explicitly when idle. [Thai qualification notes](docs/RELEASE_NOTES_v0.47.0_TH.md) · [NoriCortex design](docs/NORI_CORTEX_AND_SUBAGENT_MODEL_POLICY_TH.md) · [Architecture](docs/NORI_NEXT_ARCHITECTURE_TH.md).
- **v0.45.13** Promotes identical Assistant Milestones to Final without persisting a duplicate, avoids unnecessary follow-up inference for ordinary conversation, and shows live total response time plus persisted per-Model-round generation durations. [Thai release notes](docs/RELEASE_NOTES_v0.45.13_TH.md).
- **v0.45.12** Moves Group-owned Archived Attachments and Generated Files out of the Composer into one Group Files entry under each SessionGroup in the Sidebar. The entry opens a single Popup with both file sections; Group ownership, storage and deletion semantics remain unchanged. [Thai release notes](docs/RELEASE_NOTES_v0.45.12_TH.md).
- **v0.45.11** Preserves saved-message attachments and generated Output in Group-owned Archive when a Session is deleted, removes only unsubmitted staged files with the Session, and removes all Group-owned files when the SessionGroup is deleted. Composer staged files and Activity milestones are Core-owned and recover after refresh. Group Archive paths and Output downloads are hardened against symlink/junction traversal and pathname replacement races. [Thai release notes](docs/RELEASE_NOTES_v0.45.11_TH.md) · [Attachment guide](docs/CHAT_ATTACHMENTS_TH.md) · [Session persistence](docs/SESSION_STATE_PERSISTENCE_TH.md).
- **v0.45.10** Makes Work Progress durable and Session-owned, reconstructs saved work after refresh, and transfers Task ownership through Context Handoff without cloning or replaying Tool Actions. [Thai release notes](docs/RELEASE_NOTES_v0.45.10_TH.md).
- **v0.45.9** Makes Nori Core the durable owner of background runtime state and progress, adds provider-neutral Tool discovery and tri-state model capability, scopes uncertain effects to verified resources, hardens ChatGPT-MCP Tunnel ownership, and includes the editable LAN port-8898 launcher. [Thai release notes](docs/RELEASE_NOTES_v0.45.9_TH.md) · [Tool Capability & Discovery](docs/TOOL_CAPABILITY_AND_DISCOVERY_TH.md).
- **v0.45.8** Adds Core-owned Understanding Lifecycle inspection and Effect review through ChatGPT-MCP, with shared Provider/Core conformance. [Thai release notes](docs/RELEASE_NOTES_v0.45.8_TH.md).
- **v0.45.7** Makes Stop-Nori.cmd close the complete installation lifecycle: Nori Core and its process tree, detached ChatGPT-MCP Tunnel roots and descendants, and any still-running Tunnel startup launcher. It also reconciles stale Core/Tunnel runtime markers without terminating unrelated processes. DPAPI credential ACLs are re-hardened after ZIP extraction under the same Windows account. Portable acceptance extracts, starts, stops, moves the folder to a path with spaces, and starts/stops again. [Thai release notes](docs/RELEASE_NOTES_v0.45.7_TH.md).
- **v0.45.6** Makes ChatGPT-MCP Tunnel auto-connect reliable after Core startup and Settings save, with bounded readiness retries and serialized starts. [Thai release notes](docs/RELEASE_NOTES_v0.45.6_TH.md).

- **v0.45.2** Enforces one Nori Core instance per installation folder with an atomic root-scoped lock, serialized stale-lock recovery, fail-closed handling of malformed locks, and duplicate-start recovery. Stop can rediscover a verified instance when its lifecycle state file is missing and verifies process-tree and listener shutdown before cleanup. [Thai release notes](docs/RELEASE_NOTES_v0.45.2_TH.md).

- **v0.45.1** Adds ChatGPT-MCP External Intelligence Mode, with separate control-channel selection and backend enforcement. [Thai release notes](docs/RELEASE_NOTES_v0.45.1_TH.md).

- **v0.45.0** Adds the experimental ChatGPT-MCP External Intelligence bridge and a Settings UI for Secure Tunnel credentials and Start/Stop lifecycle. ChatGPT can read Nori Core state and operate approved tools through Nori's own permissions, effect journal and activity audit without invoking a Nori model. Disabled by default. See [release notes](docs/RELEASE_NOTES_v0.45.0_TH.md), [Thai MCP guide](docs/CHATGPT_MCP_PROVIDER_TH.md), [Tunnel settings guide](docs/CHATGPT_MCP_TUNNEL_TH.md) and [direct Nori Tools guide](docs/CHATGPT_DIRECT_NORI_TOOLS_TH.md).

- **v0.44.1** Adds a bundled Headless Shell-only Portable Browser runtime and verified Graceful Shutdown with Process Tree Fallback, listener-port ownership checks, and actual move/delete acceptance. [Thai release notes](docs/RELEASE_NOTES_v0.44.1_TH.md).
- **v0.44.0** Adds lifecycle-aware Safe Suspension and safe Resume, prevents stale approval replay, gives parent cancellation precedence, and reconciles interruption during consolidation. Recovers Tool Discovery from the full live catalog, validates live schemas before dispatch, and hardens Browser navigation and profile shutdown. [Thai release notes](docs/RELEASE_NOTES_v0.44.0_TH.md).

- **v0.43.6** Stop-Nori verifies and terminates the complete owned Windows process tree, including nested Node/MCP child processes, before reporting success or clearing lifecycle state. PID creation-time checks protect unrelated processes. [Thai release notes](docs/RELEASE_NOTES_v0.43.6_TH.md).

- **v0.43.5** Resource-scoped uncertain-effect blocking, Windows extended-path normalization for LocalComputer, and regression coverage; independent resources continue while uncertain resources remain protected. [Thai release notes](docs/RELEASE_NOTES_v0.43.5_TH.md).
- **v0.43.4** Chat-first autonomous effect readback, inspected continuation, work completion checks, current host date/environment, read-only Workspace and complete responsive Context counters. [Thai release notes](docs/RELEASE_NOTES_v0.43.4_TH.md).

- **v0.43.3** Makes Ollama inference and Automatic Memory work timeouts unlimited by default; explicitly set 0 for unlimited or keep a positive configured timeout. Stop, foreground preemption and real connection failures remain effective. [Thai release notes](docs/RELEASE_NOTES_v0.43.3_TH.md).

- **v0.43.2** Removes the hidden two-minute deadline from foreground Ollama Understanding Analysis, live re-analysis and consolidation; the configured Ollama idle timeout and user Stop remain effective. [Thai release notes](docs/RELEASE_NOTES_v0.43.2_TH.md).

- **v0.43.1** Preserves the selected Ollama context allocation and Workspace execution settings across same-Session context renewal, distinguishes requested and reported context sizes, and protects the active Group policy from concurrent changes. [Thai release notes](docs/RELEASE_NOTES_v0.43.1_TH.md).
- **v0.44.2** Restores and verifies both bundled Full Chrome and Chromium Headless Shell in the Portable Runtime. [Thai release notes](docs/RELEASE_NOTES_v0.44.2_TH.md).

- **v0.43.0** Integrates an optional Goal → Understanding → Knowledge → Self → Capability → Confidence → Plan → Action → Reflection workflow into WorkingMindset and the existing Understanding Analysis. No extra mandatory model calls or execution stages; normal conversation stays natural. [Thai release notes](docs/RELEASE_NOTES_v0.43.0_TH.md).

- **v0.42.1** Unifies default WebAccess search with the bundled/configured SearXNG service, exposes configuration and per-attempt coverage, and improves evidence-calibrated, exploratory reasoning. [Thai release notes](docs/RELEASE_NOTES_v0.42.1_TH.md).

- **v0.42.0** Adds Natural Conversational Autonomy, independent Conversation and Nori Activity panes, live steering, ThinkingForEfficiency (FE/TFE), reusable principle synthesis and shared-hypothesis review status. See [Thai release notes](docs/RELEASE_NOTES_v0.42.0_TH.md). Independent semantic verification and unattended long-duration research remain ongoing roadmap items.

- **v0.41.0** Adds exploratory collaboration, scoped provisional evidence assessments, revision-bound explicit global hypothesis transfer, durable paged research history and native provider resource accounting. [Thai release notes](docs/RELEASE_NOTES_v0.41.0_TH.md).

- **v0.40.0** Adds ThinkingDesignForGrowth (DFG) alongside CNX/AR/EVO, integrates adaptive thinking hints into Understanding Analysis, learns private source-linked workspace hypotheses from dialogue and verified broker receipts, and supports adaptive same-Session continuation without a no-progress-only stop. [Thai release notes](docs/RELEASE_NOTES_v0.40.0_TH.md) · [Knowledge Evolution roadmap](docs/KNOWLEDGE_EVOLUTION_PLAN.md).

- **v0.39.1** Renews context after a tool was blocked before dispatch or a read-only operation failed, while still requiring reconciliation for uncertain effects. [Thai release notes](docs/RELEASE_NOTES_v0.39.1_TH.md).

- **v0.39.0** Searches tool schemas directly across executable plugins. LocalComputer loads its live catalog and adds file and folder copy/delete, Windows drag, package inspection, and configured SSH/SFTP targets. [Thai release notes](docs/RELEASE_NOTES_v0.39.0_TH.md).

- **v0.38.0** Improves execution reliability, large Understanding retrieval and live Context updates; learns reusable tool parameter patterns from successful broker calls. [Thai tool experience guide](docs/TOOL_EXPERIENCE_TH.md) · [Thai release notes](docs/RELEASE_NOTES_v0.38.0_TH.md).

- **v0.37.0** Renews execution contexts within the same Session, shows live Context and Understanding usage, and preserves source-linked checkpoints and effect receipts across rounds. [Thai guide and limits](docs/EXECUTION_ROUNDS_TH.md) · [Thai release notes](docs/RELEASE_NOTES_v0.37.0_TH.md).

- **v0.36.0** Makes Understanding Core the default Chat workflow. Nori restores project continuity across Sessions, records consequential effects before dispatch, and imports grounded knowledge with automatic receipt verification under EpiWeave Allow All. [Thai release notes](docs/RELEASE_NOTES_v0.36.0_TH.md).

- **v0.35.0** Adds chat commands for task recovery, scoped read permission, and provider-advertised reasoning effort. [Thai release notes](docs/RELEASE_NOTES_v0.35.0_TH.md).

- **v0.34.0** Adds ChatGPT with browser sign-in and keeps your place when reading earlier messages during a reply. [Thai release notes](docs/RELEASE_NOTES_v0.34.0_TH.md).

- **v0.33.0** Adds WorkingMindset as the default conversational style and lets you select enabled Skills with `@` in Chat. [Thai release notes](docs/RELEASE_NOTES_v0.33.0_TH.md).

- **v0.32.1** Removes default Agent round and Tool call count limits, including the per-response Tool cap. Workspace caps remain configurable. [Thai release notes](docs/RELEASE_NOTES_v0.32.1_TH.md).

- **v0.32.0** Adds a fixed loopback port for the bundled SearXNG through `NORI_SEARXNG_PORT`. Includes experimental Self-Evolution with isolated Core switching and Data rollback. [Thai release notes](docs/RELEASE_NOTES_v0.32.0_TH.md).

- **v0.31.0** Adds chat file attachments, previews, Monaco for code and file results from tools. [Thai release notes](docs/RELEASE_NOTES_v0.31.0_TH.md).

- **v0.30.0** Accepts chat additions during active work, streams Ollama tool rounds, shows dependency-aware work progress, and adds local process lookup and editor connection controls. [Thai release notes](docs/RELEASE_NOTES_v0.30.0_TH.md).

- **v0.29.0** Adds independent Workspace Agent round and Tool-call limits, both unlimited by default, and foldable model thinking beside the chat answer. [Thai release notes](docs/RELEASE_NOTES_v0.29.0_TH.md).

- **v0.28.0** Runs staged work and continuation from Chat and fixes Chat submission on LAN HTTP. Ollama requests and accepted tasks run on the Nori server. [Thai release notes](docs/RELEASE_NOTES_v0.28.0_TH.md).

- **v0.27.2** Adds opt-in private LAN IP binding via `NORI_HOST`, required HTTP Basic password (auto-generated on first LAN launch), secure-by-default localhost fallback and status/lifecycle verification. HTTP Basic is unencrypted, so use trusted private LAN only. [Thai config guide](docs/CONFIG_TH.md).

- **v0.27.1** Requires fully bundled Chromium and Headless Shell and documents all supported Config overrides. [Thai release notes](docs/RELEASE_NOTES_v0.27.1_TH.md).
- **v0.27.0** Includes native Windows SearXNG in the Portable ZIP, with default multi-engine search and an option for an existing server. Workspace Plugin and Skill settings apply to live Chat. [Thai release notes](docs/RELEASE_NOTES_v0.27.0_TH.md).
- **v0.26.0** Adds OpenRouter and OpenCode alongside Ollama, with model selection in Chat and live provider settings. [Thai release notes](docs/RELEASE_NOTES_v0.26.0_TH.md).

- **v0.25.9** Preserves chat messages when routing is blocked, supports read-only web continuation during pending review, and lets users dismiss an unverified Tool review. [Thai release notes](docs/RELEASE_NOTES_v0.25.9_TH.md).

- **v0.25.8** Durable Chat Tickets preserve the current request across round limits, browser reload and Session handoff. The composer uses one Send/Stop control. [Thai release notes](docs/RELEASE_NOTES_v0.25.8_TH.md).

- **v0.25.7** The Workspace Plugins UI enables or disables WebAccess and LocalComputer and saves the chosen permission in one change. [Thai release notes](docs/RELEASE_NOTES_v0.25.7_TH.md).

- **v0.25.6** Uses available Task requirements directly for instruction details, and retrieves receipts that match the requested historical result. [Thai release notes](docs/RELEASE_NOTES_v0.25.6_TH.md).

- **v0.25.5** Recovers the original requirements when a linked Task resumes after the source request leaves recent Chat context. A matching retained Workspace checkpoint can supply the history after source Session deletion. [Thai release notes](docs/RELEASE_NOTES_v0.25.5_TH.md).

- **v0.25.4** Contextual Task continuation in Chat. Nori interprets the latest message against the current Session, Workspace history, and open Tasks. It can resume a uniquely identified Task, ask which Task to resume, or continue the conversation. [Thai release notes](docs/RELEASE_NOTES_v0.25.4_TH.md).

- **v0.25.3**: Chat Context usage (native Ollama tokens), on-demand Group-scoped historical Git/Test/Build and OngoingUnderstanding work-checkpoint retrieval, and operator-authorized default Enabled + Allow All for OngoingUnderstanding and shared EpiWeave Knowledge, respecting per-Group Ask/Disabled overrides. [Thai release notes](docs/RELEASE_NOTES_v0.25.3_TH.md).

Implemented and exercised on Windows 10:

- **Chat-first Workspace (v0.24.0).** Sending the first message opens a Workspace and Session as needed. Workspace brings together Profile Memory, OngoingUnderstanding, Tasks and Knowledge. [Thai guide](docs/SESSIONGROUP_WORKSPACE_TH.md).
- **Automatic Tasks and live continuation (v0.24.0).** An authorized action that changes state can start a durable Task from ordinary Chat. An eligible task can move to a new Session once during the same run, using the original request, verified tool receipts and a pinned OngoingUnderstanding revision.
- **Private Git Knowledge (v0.24.0).** Successful Git status and commit observations include timestamps and receipt references, and stay available to the originating Workspace. [Thai release notes](docs/RELEASE_NOTES_v0.24.0_TH.md).

- **Durable SessionGroup Workspace (v0.23.0)**: A SessionGroup is the permanent project identity. Sessions are disposable Chat windows; Agent Rules, model, Tools, Thinking, Context Window and Auto Rollover settings persist once in the Group's `workspace.json`, Group memory/Tasks/Plugin Allow and a bounded `continuity.json` remain when every Session is deleted. Fresh Sessions reopen these policies and receive a read-only, source-linked Group status. See [Thai Guide](docs/SESSIONGROUP_WORKSPACE_TH.md).
- **SessionGroup-wide Plugin Allow/Ask (v0.23.0)**: Permissions already persist in each SessionGroup rather than Session; the Plugins UI now consolidates controls per selected Group and exposes them in SessionGroup Details. Allow persists across existing Sessions, newly created Sessions and rollover, with other Groups isolated. As of v0.25.7, WebAccess and LocalComputer use one control for activation and permission. [Thai Guide](docs/GROUP_PLUGIN_PERMISSIONS_TH.md).
- **Historical: Automatic Safe Rollover by Default (v0.23.0)**: All new Sessions begin with Safe Rollover ON. For older v0.22 Sessions, revision-0 default-off is migrated to ON, but explicit operator opt-outs remain OFF. Core reads active Ollama Context from `/api/ps`, compares native prompt-token usage against 85%, and automatically produces source-bound, unverified AI handoff and a blank successor after a completed turn only if no Group Durable Task or Session Tool history exists. It does not disable enabled Tool capabilities merely for rollover; actual Tool actions block it. Opt-out remains available. See [Thai Guide](docs/AUTO_ROLLOVER_DEFAULT_TH.md).
- **Opt-in Automatic Safe Rollover (v0.22.0)**: Default OFF. With an operator's explicit per-Session opt-in, Tools OFF, no Durable Tasks or prior Agent Tool activity, a configured Context Window and an actual Ollama prompt-token count >=85% of requested window after a successful turn, Core generates a Tool-free, source-bound summary and creates an empty successor Session. No Tool/Task/Approval replay, opt-in can be revoked, auto state visible in Context, successor inherits opt-in. See [Thai Guide](docs/AUTO_SAFE_ROLLOVER_TH.md).
- **Safe Context Rollover (v0.21.0)**: Ollama-generated Session handoff draft with exact source Message IDs, uncertainties, 10-minute single-use version-bound Preview; automatic near-context recommendation, explicit operator-confirmed creation of a blank successor Session, safe Durable Task revision/status checks, no replay of Tools/approvals or automatic EpiWeave promotion. Legacy manual Handoff remains supported. See [Thai Guide](docs/SAFE_CONTEXT_ROLLOVER_TH.md).
- **Long Session Context (v0.20.0)**: bounded reverse JSONL scanner (no complete transcript load), 80-message Chat pages with stable UUID cursors and Load Earlier UI, historical Context Knowledge import beyond previous 500-message cap (0–100000 offset), source ID/role/temporal provenance and safe preview invalidation. Reviewed EpiWeave writes stay operator-approved. See [Thai Guide](docs/LONG_SESSION_CONTEXT_TH.md).
- **Automatic Memory Reliability (v0.19.0)**: no per-item review, durable 120-slot work queue plus 1000 deferred source IDs, complete message provenance beyond the last 500 turns, restart-safe wake after Chat preempts extraction, user rejection precedence, scoped Global/Group classification safeguards, privacy-pattern filters and Group queue/error/retry UI. See [Thai Guide](docs/AUTOMATIC_MEMORY_TH.md).
- **Automatic Profile Memory (v0.18.0)**: by default Nori learns stable preferences from completed Nori user turns after sending the response, independently updating Global and SessionGroup profiles without per-item review or approval. Core binds real message evidence; hypotheses remain tentative, duplicates are reduced, corrections can be disputed, and queue survives restarts. Enable/Pause and select extraction Ollama model in Memory settings. See [Thai Guide](docs/AUTOMATIC_MEMORY_TH.md).
- **Memory Evidence (v0.17.0)**: retained source-linked entry format, revision integrity and manual correction tools; automatic entries bypass the previous review requirement. See [Thai Guide](docs/MEMORY_EVIDENCE_REVIEW_TH.md).
- **Two-Level Memory (v0.16.0)**: Global and SessionGroup profiles with independent bounded revision history (five previous snapshots by default plus the current; oldest pruned). OngoingUnderstanding's separate historical revision chain is NOT subject to Memory retention. See [Thai Guide](docs/TWO_LEVEL_MEMORY_TH.md).


- **AI Answer Knowledge Proposals (v0.15.0)**: choose user messages, AI answers, or both for reviewed Context ingestion. Assistant-generated information stays unverified, with Model/Provider, originating message/time and unverified citation URLs. EpiWeave is a reference library, not an active-task authority; OngoingUnderstanding retains current task/next-step memory. See docs/AI_ANSWER_KNOWLEDGE_TH.md.


- **Session Context Knowledge Import (v0.14.0)**: opt-in review of user-written messages from the selected Nori Session, with adjustable bounded history window, message ID/timestamp provenance, preview verification and user-approved global EpiWeave writes. No assistant/tool content used as primary source. See [Thai Guide](docs/SESSION_CONTEXT_KNOWLEDGE_TH.md).


- **Reviewed Knowledge Import (v0.13.0)**: opt-in AI proposal from Nori's per-Group OngoingUnderstanding, source-linked previews with related existing claims, manual selection and global-sharing confirmation before atomic EpiWeave write. No automatic ingestion of ChatGPT memory or raw context. See [Knowledge Import Thai Guide](docs/KNOWLEDGE_IMPORT_TH.md).


- **EpiWeave Global Knowledge (v0.12.0)**: a shared temporal/evidence-linked Knowledge Graph across all SessionGroups, independent of Session/Group deletion, with MCP Tool Broker, Ask/Allow permissions, and operator-only Reset-Data.cmd (see [EpiWeave Thai Guide](docs/EPIWEAVE_TH.md)).

- Browser UI: SessionGroups with child Sessions, Chat history, Ollama model picker and SSE responses; **confirmed deletion of an individual Session or an entire SessionGroup** with scoped data cleanup and active-work protection
- Core HTTP API: Group/Session persistence, Global Memory and per-Group versioned OngoingUnderstanding SQLite memory
- **Local Computer Plugin**: copied/adapted from MIT-licensed LConnect 1.3.2 into Nori, with 154 MCP tools, `skill.md`, unified Plugin discovery, always-readable metadata, enable/disable per Group, configurable **Ask Before Use / Allow All**, short-lived single-use tickets and audit
- **Durable Tasks (Phase 1)**: Group-scoped persistent Task Ledger with Goal, Steps, Summary, Checkpoint, Action Journal, optimistic revision control, and explicit continuation across Sessions. A write-ahead record is persisted before Tool dispatch, and uncertain outcomes require operator reconciliation rather than automatic replay; repeated identical side-effect calls within one Task are blocked. Web UI Tasks panel and Core Task APIs. No background scheduling/automatic context rollover yet.
- **Durable Tasks (Phase 2, first increment)**: AI Task Plan Proposal uses the selected Ollama model in JSON mode to recommend new steps. The Web UI lets the user review/edit and explicitly approve the plan; single-use preview token, revision check and append-only merge preserve existing verified/in-progress steps. No planning-time Tools, no AI-authored completion claims, no autonomous execution.
- **Context Budget + Safe Session Handoff (v0.11.0)**: per-Session optional target `num_ctx` (1024–262144), heuristic UTF-8 byte-based usage warning explicitly distinguished from previous Ollama-reported `prompt_eval_count`/`eval_count`; reviewable operator-provided summary and Task-linked fresh Session via a confirmation/revision-guarded Core API and Browser buttons. It does not replay conversations, old Tool Approvals or Tool Actions. **No automatic context rollover yet.** See [คู่มือ Context / Handoff](docs/CONTEXT_HANDOFF_TH.md).
- **Durable Tasks (Phase 2, evidence increment)**: per-step operator-attested evidence notes with optional references to succeeded Tool Action IDs, append-only Progress Event history and Group/Task revision guards. Browser Task details distinguishes attested `verified` from legacy `verified` without attestation. Tool success or an AI answer alone never creates attested verification. Progress APIs use the same LAN HTTP Basic authentication gate when private LAN access is explicitly enabled; Plugin permissions are not an authentication mechanism.
- **Web Access Plugin**: public web search (configurable SearXNG/Brave; Wikipedia-only fallback with no key), secure URL Reader using Mozilla Readability and public DNS/redirect checks, bundled Playwright Chromium Browser (with Headless Shell) with per-Group profiles and an authenticated loopback egress proxy enforcing DNS-checked, IP-pinned HTTP/HTTPS connections, and controlled file downloads with SHA256. Permission: Plugin disabled until enabled, read-only tools allowed on enable, Ask Before Use for browser/navigation/interactions/downloads, Allow All with explicit Group risk consent.
- **Creative Apps Plugin (renamed VGate copy)**: portable, self-contained MIT VGate 0.1.5 MCP Gateway for Blender, Unity, Godot, Roblox Studio, MonoGame and CLIP STUDIO PAINT; tell Nori the actual executable or project directory **directly in Chat**. The model discovers the Plugin's skill.md, selects creative_set_program_location and validates/persists the path after SessionGroup Ask/Allow permission. Directly supported connector paths are sent to VGate; other paths are saved as hints (not falsely reported connected). All six providers default Disabled.
- **OngoingUnderstanding per SessionGroup**: uses actual MIT-licensed OngoingUnderstanding v0.2.0 SQLite revision store bundled in the modular Nori Core, one independent hashed revision chain/database per Group; persistent context bootstrap across Sessions, manual/model-driven note saves with per-Group **Ask Before Use / Allow All**, revision history and integrity verification; preserves legacy JSON and Global Memory separately
- **Seven imported portable Skill-only Plugins**: ThinkingCNX, ThinkingAR, ThinkingEVO, ThinkingDesignForGrowth, ThinkingForEfficiency, MakePortableProgram and MakeModularProgram, with 25 reference files. Invoke the five Thinking Skills using @CNX, @AR, @EVO, @DFG and @FE (also @TFE or @ThinkingFE, or their full names); combine them in one message when useful. They use the unified Plugin registry, support per-Group enable/disable and on-demand allowlisted reference reading; no Tool permissions are granted by Skills.
- **WorkingMindset** is Nori's default chat style. Nori can discuss and develop an idea with you, follow the context when you ask it to act, and use specialist Skills for complex work. Turn off **Plugins → WorkingMindset** in a SessionGroup to return to the original chat style. It also applies when Chat Tools are off. Type **@** in the chat composer and choose an enabled Skill, such as `@ThinkingAR`, to apply it to that message.
- **Agent Tool Calling in Chat**: Ollama native tool calls → Plugin Discovery → skill.md → selected Tool Schema → execution via Core permissions; inline Ask Before Use approval, Allow All execution without repeated prompts, event traces and restart-safe interrupted state
- **Start / Stop / Status**: portable Windows launch controls, PID + creation time + command-line identity checking, duplicate-start handling
- Windows-x64 portable ZIP with bundled Node.js and isolated MCP dependencies for Local Computer and Creative Apps; no separate Node installation on target
- Ollama independent service, configurable URL

**Not implemented yet:** automatic task-step verification, unattended Durable Agent scheduler and automatic Session/context rollover, synchronization with the separately installed OngoingUnderstanding MCP (Nori embeds its upstream SQLite Store but does not expose upstream nine MCP tools), durable autonomous task scheduling and automatic cross-Session handoff, TLS-based authenticated remote access across untrusted networks, provider adapters for OpenAI/ChatGPT. Nori supports **model-driven tool selection in a single chat turn**, but is not yet a fully autonomous long-running Agent.

## Run in your project folder

Project: `T:\Space\Projects\ProjectsAI\Nori`

GitHub: https://github.com/funggier/Nori

1. Start **Ollama** separately; confirm models are installed (`ollama list`).
2. Run `Start-Nori.cmd` to start Nori in the background.
3. Open http://127.0.0.1:8787/
4. Use `Status-Nori.cmd` to verify state and `Stop-Nori.cmd` to stop only this folder's Nori process tree.
5. Create a SessionGroup, then a Session, select a model in Chat and send messages.
6. To delete a Session, use its trash icon in the sidebar (or the current Session toolbar), type its exact title and confirm. This permanently removes only that Session and its conversation/checkpoints, not the Group memory. To delete a whole SessionGroup use its trash icon, type the exact Group name and confirm. This removes its Sessions, Plugin configuration and SQLite OngoingUnderstanding history, while keeping Global Memory and other Groups. **No undo or Recycle Bin:** back up Data before deleting important work. Active Chat or Understanding refresh blocks deletion until it is stopped/finished.

If using the development folder, Node.js 24+ is required **unless** you place `Runtime/node.exe` under Nori. The portable ZIP already contains this runtime.

## Local Computer Plugin

1. Create or select a SessionGroup.
2. Choose **Plugins → Local Computer**.
3. Read the Plugin's `skill.md`, then enable the Plugin for **this group only**.
4. Inspect available Skill and Tool metadata even while the Plugin is disabled. Choose **Ask Before Use** (default) or **Allow All** (requires a risk-acknowledgement confirmation) per group.
5. In Chat, enable the **Tools** checkbox and use an Ollama model that supports native Tool Calling (tested: `qwen3.5:4b`). Nori discovers the Plugin, reads `skill.md` and inspects selected Tool Metadata automatically. Ask mode shows a confirmation card in chat; Allow All skips per-call confirmation. Manual Tools in Plugin Manager remain available.

The Plugin **runs inside Nori's own folder** via a child MCP stdio process. It does not use, change or depend on the original `T:\Space\Products\MCPTools\LConnect` at runtime. The original MIT license is preserved in `Plugins/LocalComputer/vendor/LICENSE`.

**Security:** Loopback-only by default. Opt-in private LAN requires specific IPv4 binding and HTTP Basic authentication; never open the Agent to public Internet or port forward. HTTP Basic is **not encrypted**; use trusted private LAN only and TLS for other networks. Tool permissions are not an OS security boundary; Shell, Process, Browser and Services can affect the Windows account. See [Thai config guide](docs/CONFIG_TH.md).

## Durable Tasks — explicit continuity and safe recovery

Give Nori the goal in Chat. Nori records the request before inference, saves ordered stages and their receipts for multi-step work, and reports an unconfirmed Tool outcome in Chat. Browser reloads and disconnects leave accepted work running on the Nori server. Clients on a private LAN use the server's configured Ollama connection. See the [Thai Chat continuation guide](docs/DURABLE_TASKS_TH.md).

## Web Access — research public websites

Enable **Web Access** for the SessionGroup in Plugins, then turn on Tools in Chat. Ask Nori to search current web information and cite source URLs, or read a known public URL. General search requires a configured SearXNG or Brave provider; without it the built-in fallback searches Wikipedia articles only. Playwright Chromium and its Headless Shell are mandatory components of the full Portable ZIP under Runtime/Browsers; browser navigation/interactions remain subject to user authorization. Each Browser session routes HTTP(S) through a short-lived authenticated loopback egress proxy, validates public DNS and pins the actual destination IP; this is application-level hardening, not an OS firewall or complete browser sandbox. See [Thai Web Access guide](docs/WEB_ACCESS_TH.md).

## Creative Apps — set a program location by talking to Nori

1. Open **Plugins → Creative Apps** for your SessionGroup, enable it and choose **Ask Before Use** (recommended) or **Allow All** after risk acknowledgement.
2. Turn on the **Tools** checkbox in Chat and tell Nori a real absolute program or project location, e.g. “Blender อยู่ที่ `T:\\Apps\\Blender\\blender.exe` ช่วยจำที่อยู่โปรแกรมไว้”.
3. Nori discovers Creative Apps → reads skill.md → selects `creative_set_program_location` → checks the path and requests user approval if the Group is set to Ask.
4. The machine-specific path is saved locally within Nori's `Data/Plugins/CreativeApps/`. **Blender/Unity/Roblox executable paths alone do not establish a live MCP Editor connection**; check actual bridge status before using downstream tools. Godot project folders, MonoGame workspaces and CLIP STUDIO PAINT executables can be mapped into VGate settings when validated.

See [Creative Apps Thai guide](docs/CREATIVE_APPS_TH.md). No separate path-entry form is required.

## Portable package

Run on the build machine:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build-Portable.ps1
```

Generated folder/ZIP: `dist/Nori-Portable-Windows-x64/` and `dist/Nori-v<version>-Portable-Windows-x64.zip`, with the version from `package.json`.

The ZIP includes the Windows Node.js and SearXNG runtimes, source, Plugin dependencies, LICENSE, NOTICE and third-party license texts. The bundled SearXNG starts on demand without installing Docker, WSL or Python. It omits `Data/`, user credentials, LConnect local secrets and Nori machine-specific `Config/Local.cmd`. Extract the ZIP to another drive/folder, keep its internal folder structure, then use Start/Status/Stop commands. The only external requirement for Ollama chat is a running Ollama service at the configured endpoint. Versioned OngoingUnderstanding memory is included locally in Core using Node.js 24+ built-in SQLite; the separate user's OngoingUnderstanding MCP service is not required or synchronized.

To customize settings, copy `Config/Local.example.cmd` to `Config/Local.cmd`. All supported environment override examples and their precedence are documented in the [Thai Config/Portable Guide](docs/CONFIG_TH.md). Nori's own browser, runtimes, plugins, cache, and settings stay in the relocated Nori folder by default; Ollama is an external model provider.

## Tests

```powershell
npm test
node tests/local-computer-live-smoke.js
node tests/live-agent-smoke.js qwen3.5:4b
node tests/live-real-mcp-agent-smoke.js qwen3.5:4b
node tests/live-ongoing-understanding-smoke.js qwen3.5:4b
node tests/live-creative-gateway-smoke.js
node tests/live-creative-chat-smoke.js qwen3.5:4b
node tests/live-web-access-smoke.js
node tests/live-task-planning-smoke.js qwen3.5:4b
node tests/live-task-continuation-ui-smoke.js
node tests/live-lan-chat-ui-smoke.js 192.168.1.165 qwen3.5:0.8b
node tests/live-ollama-smoke.js qwen3.5:0.8b
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\portable-lifecycle-smoke.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\portable-relocation-smoke.ps1
```

## Documentation

- [คู่มือใช้งานภาษาไทย](docs/USAGE_TH.md)
- [ไฟล์แนบ พรีวิว และไฟล์จาก AI](docs/CHAT_ATTACHMENTS_TH.md)
- [Start / Stop / Status](docs/LIFECYCLE_TH.md)
- [Local Computer Plugin](docs/LOCAL_COMPUTER_PLUGIN_TH.md)
- [AI Tool Calling in Chat](docs/AGENT_TOOL_CALLING_TH.md)
- [นำเข้า 5 Skill-only Plugins](docs/IMPORTED_SKILLS_TH.md)
- [OngoingUnderstanding ของแต่ละ SessionGroup](docs/ONGOING_UNDERSTANDING_TH.md)
- [Creative Apps / การบอกตำแหน่งโปรแกรมผ่านแชท](docs/CREATIVE_APPS_TH.md)
- [License และข้อกำหนดการแจกจ่าย](docs/LICENSING_TH.md)
- [Web Access — ค้นหา/อ่านเว็บไซต์/Browser/Download](docs/WEB_ACCESS_TH.md)
- [Durable Tasks — Task Ledger / Checkpoint / Recovery](docs/DURABLE_TASKS_TH.md)
- [Unified Plugin Design](docs/PLUGIN_SYSTEM_ARCHITECTURE_TH.md)
- [Browser/API Design](docs/WEB_UI_API_ARCHITECTURE_TH.md)
- [Background Agent / Runtime State / Persistent Thinking](docs/BACKGROUND_AGENT_RUNTIME_STATE_TH.md)
- [SessionGroup Architecture](docs/SESSION_GROUP_ARCHITECTURE_TH.md)
- [Roadmap](docs/ROADMAP_TH.md)
- [Decision Log](docs/DECISIONS_TH.md)
