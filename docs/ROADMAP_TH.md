# Nori Roadmap (2026-12-02)

**Status legend**: [x] implemented / verified in MVP, [ ] not yet implemented; no checkbox represents completion of an entire higher-level architecture.

## M0 — Design / Project Setup
- [x] Create local repository `T:\Space\Projects\ProjectsAI\Nori` and GitHub `funggier/Nori`.
- [x] Document SessionGroup-only Browser UI and API-first architecture.
- [x] Document Unified Plugin model: Skill Only, Tool Only, Both; metadata-first lookup.
- [x] Choose portable/relocatable Nori as baseline, with Ollama **external** to its package.
- [x] Apache-2.0 Core and upstream MIT Plugin notices recorded; GitHub repository currently private. Public release decision remains separate.

## M1 — Working Browser + Ollama MVP (0.1.0)
- [x] HTTP Core API and Browser UI.
- [x] Multiple SessionGroups with nested Sessions; persistent message history; scoped DELETE Session/SessionGroup with typed confirmation, active-work guard and per-group SQLite close/cleanup.
- [x] Ollama API model discovery, real chat streaming and per-Session Model Picker.
- [x] Global Memory and local Group Understanding store with revision conflict checks.
- [x] Optional manual local Understanding summarization using Ollama.
- [x] Unified Plugin Registry discovery and `skill.md` reading.
- [x] Portable ZIP including Node.js Runtime, separate from Ollama; actual extracted-to-a-different-path relocation test passed.
- [x] Automated fake-provider API/persistence tests and live Ollama smoke test.
- [ ] Manual interactive Browser UI acceptance across responsive screen sizes.
- [ ] Error recovery after crash and context-limit handling beyond basic MVP.
- [x] Manual Local Computer Tool execution through copied MCP runtime (154 Tools), Group enablement, selectable Ask Before Use / Allow All Permission, discoverable metadata regardless of enablement, single-use approval tickets and audit.
- [x] Creative Apps Plugin copied from VGate 0.1.5 with all six disabled providers, per-Group permissions, natural language executable/project path setup and explicit unverified MCP bridge status.
- [x] Web Access Plugin Phase 1: Wikipedia-only fallback / configurable general SearXNG & Brave, public URL Reader with DNS-pinned SSRF/redirect checks, Playwright Core/portable Chromium Browser, controlled downloads and per-SessionGroup Ask/Allow.
- [x] Web Access Browser egress hardening (v0.7.1): authenticated per-browser loopback HTTP(S) CONNECT proxy, public DNS/IP pinning, intercept and reject local addresses, IPv6 transition ranges, live Chromium localhost and JavaScript-fetch denial tests; this is application-level protection, **not** an OS sandbox/firewall.
- [ ] Add OS-level egress sandbox, authenticated provider settings UI and broad multi-site acceptance testing across Chromium/Firefox/WebKit and search providers.
- [ ] Verify real downstream Blender/Unity/Godot/Roblox/MonoGame/CLIP STUDIO Editor bridges on installed targets and expand path-to-connector support where upstream permits.
- [x] Portable Start / Stop / Status commands with exact process identity validation.
- [x] AI-driven Plugin discovery/Skill reading/Tool Schema search and single-turn Tool Invocation from Chat with Ask/Allow enforcement; tested with real Ollama model using fake-read-only adapter and separately end-to-end with real copied MCP list_directory on Nori folder.
- [ ] Durable autonomous Agent task loop across multiple Sessions and automatic context handoff.

## M2 — Continuity / Understanding
- [x] Integrate **upstream OngoingUnderstanding SQLite revision store** as a portable Nori Plugin, physically separate per SessionGroup, preserving legacy JSON and Global Memory; optimistic revisions, hash-chain verification, context bootstrap and native AI memory notes.
- [ ] Synchronize with independently installed OngoingUnderstanding MCP runtime/database (not included in this milestone).
- [x] Durable Task Ledger (v0.8.0 Phase 1): Group-scoped JSON atomic persistence, manual Goal/Plan/Checkpoint, write-ahead Tool Action Journal with argument SHA256, duplicate-write guard, uncertain crash recovery and explicit cross-Session bootstrap.
- [x] AI Task Plan Proposal (v0.9.0 first Phase 2 increment): selected Ollama model returns structured steps, review/edit in Browser UI, append-only human-confirmed Task update, revision-bound single-use preview token, no Tool Calling or automatic execution.
- [x] Task Step Evidence (v0.10.0): user-confirmed per-step status/evidence note, optional successful Tool Action references, append-only Progress Event history, revision guard, readable UI distinction between attested verified and legacy verified. This is operator attestation, not automated independent verification.
- [x] Context Budget Monitoring + Safe User-Confirmed Handoff (v0.11.0): advisory UTF-8 estimate, actual Ollama usage if provided, per-Session configurable num_ctx, revision-bound Task-linked new Session without replaying approvals/side-effects, REST and Browser UI; **not automatic rollover**.
- [ ] Fully automated Context Bootstrap beyond explicit Task selection; automatic model-driven execution/progress verification and independent proof validation.
- [ ] Automatically hand off an active task to a new Session when context limits require (currently manual-confirmed Safe Handoff only).
- [x] Task-level crash recovery and permission-safe Tool journal: running/dispatching become paused/needs_review after restart, no approval replay or identical repeated side-effect Tool calls in the same Task.
- [ ] Cross-process scheduling, robust external idempotency keys and fine-grained action reconciliation for concurrent multiple Core Instances.
- [x] Distinguish Global Memory from per-SessionGroup OngoingUnderstanding and per-Session messages; Context bootstrap loads current group snapshot.
- [ ] Fine-grained memory provenance, policy and scope precedence for multiple model providers.

## M3 — Unified Plugins / Provider Expansion
- [ ] Provider adapters for OpenAI API, OpenRouter, OpenCode (model/agent modes).
- [ ] Verify supported/authorized ChatGPT web sign-in integration (do not assume direct web-account API).
- [ ] Install/update/enable/disable Plugins and resolve dependencies/capabilities.
- [x] Local Computer (adapted copy of LConnect 1.3.2, MIT) MCP Tool invocation via manual UI, per-Group access and audit; 154 tools discovered and safe tool exercised.
- [x] Bounded model-driven Tool Calls through skill.md + progressive discovery and user approvals; Core approval/pending status and audit.
- [x] Explicit Task selection supports manual continuation in another Session with Goal/Plan/Checkpoint/Last Answer context without replaying executed Tool Actions.
- [ ] Automatic Session creation/context rollover and complete Tool-result/provenance persistence.
- [x] Import 5 Skill-only Plugins with original skill.md plus 23 references, on-demand reference reads, per-Group toggle and path allowlisting.
- [ ] Full plugin installation/update/uninstallation, dependency/version compatibility and package provenance verification.
- [ ] Full provider capability inspection, stream/tool compatibility and rich model settings.

## M4 — Advanced Agent / Governance
- [ ] Planning and execution controller with reliable verifiable outcomes.
- [ ] Research Opportunity & Approval System (ROAS) for new projects and resource allocation.
- [ ] Sandbox/host permissions and logging for actual machine actions.
- [ ] UX polish, full documentation, backup/export/import and release packaging.

## Development quality gates
- Do not confuse saved notes with live execution state.
- Verify the local project and GitHub before altering them.
- Do not trim target capabilities to fit present hardware. Expose controls/presets for genuine performance/quality tradeoffs.
- Preserve relative paths; explicitly disclose any nonportable external dependency.
- Record milestones, evidence, remaining issues and Git commit in OngoingUnderstanding.

## M6 — EpiWeave Shared Knowledge Plugin (v0.12.0)
- [x] Bundle standalone EpiWeave MCP (SQLite temporal knowledge graph) as a new optional Skill + Tool Plugin.
- [x] Global knowledge database under Data/Global/EpiWeave: one store for every SessionGroup, outside the deletion lifecycle of Session/Group.
- [x] Agent Nori tool-discovery, Ask/Allow, single-use approval ticket, permission revision checks, and minimal audit integration.
- [x] Atomic EpiWeave write, FTS/graph retrieval, historical claims/events, confidence and provenance; Group/Session identity stamped by Nori broker rather than trusted from Model output.
- [x] Independent Reset-Data.cmd with Y/y; runs when Nori is running or stopped; does not erase Nori/OngoingUnderstanding.
- [x] Integration tests cross-Group retrieval, Group/Session deletion persistence, CLI Reset, API permission, Agent MCP discovery/use.
- [x] No EpiWeave start on ordinary chat fast path.
- [x] Controlled upgrade of the real local Nori installation to v0.13.0, with SHA-256-verified Data/Config backup and original Session retained (2026-12-03); synthetic Chromium/Ollama acceptance passed. User-data import intentionally not performed.
- [ ] Automatic extraction from user-authorized Context/OngoingUnderstanding, evidence reliability evaluation, semantic graph embeddings and scoped knowledge privacy policies beyond this trusted local global store.

## Nori v0.13.0 — Reviewed Knowledge Import
ผู้ใช้สามารถเปิด EpiWeave ใน SessionGroup แล้วคลิก "วิเคราะห์ความรู้จาก OngoingUnderstanding" เพื่อให้โมเดลที่เลือกเสนอ Atomic Claims จาก OngoingUnderstanding ของ **Nori SessionGroup นั้นเท่านั้น** จากนั้นตรวจข้อมูลเดิม เลือกรายการและยืนยันการบันทึกเข้าคลัง Global โดยมนุษย์ก่อนเสมอ ไม่ใช่การนำเข้าอัตโนมัติ ไม่ใช่การอ่าน ChatGPT Context/OngoingUnderstanding ข้ามแอป ไม่ยืนยันว่าข้อมูลที่ AI เสนอถูกต้อง ดู docs/KNOWLEDGE_IMPORT_TH.md

## v0.14.0 — Session Context Knowledge Import
ผู้ใช้สามารถเลือกวิเคราะห์เฉพาะข้อความที่ผู้ใช้ส่งใน Session ปัจจุบันของ Nori ได้โดยไม่ต้องมี OngoingUnderstanding Snapshot. จำกัดช่วงต่อรอบแบบปรับได้ 5/12/20/30 ข้อความและ Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) พร้อมตรวจ Source, เวลา, ความรู้เดิมและยืนยัน Global Sharing ก่อนบันทึก ไม่ใช่การอ่าน ChatGPT Context หรือพิสูจน์ข้อเท็จจริงแบบอัตโนมัติ ดู docs/SESSION_CONTEXT_KNOWLEDGE_TH.md

## M7 — Reviewed Session Context Knowledge (v0.14.0)
- [x] Explicit Session Context source (complete user messages only), Message/Session/Group provenance and createdAt evidence time.
- [x] Operator preview, adjustable batch 5/12/20/30 and offset 0–100000 across the complete Session history (v0.20), 10-minute single-use token.
- [x] Ignore assistant/tool output; force reported/null and show lexical warning + prior related claims. Never silently create contradicted/superseded links.
- [x] Recheck source snapshot, Session existence, Global revision/generation and access before selected atomic import.
- [x] Integration tests, real Chromium UI and Ollama isolated preview tests; portable relocation acceptance remains Release gate.
- [ ] Expand scalable/streaming retrieval across long full-session histories and evidence quality/conflict review without unapproved global import.
- [ ] Controlled upgrade of live Nori v0.13.0 to v0.14.0 after release, preserving Data/Config.

## M8 — Assistant Answer as Reviewed Knowledge Source (v0.15.0)
- [x] Explicit Context source selector: user statements / complete AI assistant answers / both, with independent bounded extraction and strict provenance.
- [x] AI answers remain sourceKind=agent_synthesis, forced reported/null; source Message ID, timestamp, original Provider/Model and AI-cited URL metadata (unverified).
- [x] EpiWeave/OU separation: EpiWeave stores reusable evidence-linked knowledge; OngoingUnderstanding retains active work/next steps; Agent follows current goal, not instructions embedded in knowledge.
- [ ] Evidence corroboration with actual authorized WebAccess/tool artifacts and human acceptance before promoting confidence.
- [ ] Long history indexed retrieval, contradiction/temporal revision review.

## M9 — Two-Level Profile Memory with Bounded Revision History (v0.16.0)
- [x] Global Memory และ SessionGroup Memory แยกจาก OngoingUnderstanding
- [x] Global/Group Memory retention ตั้งได้ 0–50 รุ่นก่อนหน้า (ค่าเริ่มต้น 5) พร้อมลบรุ่นเก่าสุดที่เกินจำนวนและรักษา Current เสมอ
- [x] Legacy Global Memory data compatibility; per-revision checksums และ optimistic revision conflict detection
- [x] UI Global/Group Memory, Read-only revisions และ Chromium acceptance
- [x] Test original OngoingUnderstanding SQLite history remains intact (not pruned) after repeated Memory changes
- [ ] Add optional per-entry provenance/confidence, operator-reviewed memory inference and export/import (future work, separate permission)