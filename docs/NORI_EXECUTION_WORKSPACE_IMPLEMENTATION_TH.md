# Execution Workspace Implementation Plan

> **For agentic workers:** execute in small test-first steps using the existing repository and actual Windows runtime; no duplicate broker or permission mechanisms. Use checkbox steps.

**Goal:** model can create, execute, inspect and publish custom scripts without manual paths; all owned child processes stop reliably from Stop-Nori.cmd.

**Architecture:** Core Workspace service uses a small Windows job owner executable, portable runtime descriptors, group/shared and Session scratch paths, durable run/process evidence. Existing LocalComputer broker provides scope-bound approvals and managed-process status contracts, existing Group Files publishes outputs.

**Tech Stack:** Node.js 24, C# .NET Framework P/Invoke Windows Job Objects, PowerShell portable builder, pinned CPython embedded runtime, existing LocalComputer/EpiWeave/NoriCortex.

**Spec:** docs/NORI_EXECUTION_WORKSPACE_TH.md (user-approved 12:13, Stop hard requirement 12:17).

## Gates
- Baseline v0.47.1 immutable. User has not requested new public release yet.
- Native code executes authorized scripts under current OS account; no false sandbox claim, no new privileges. No automatic host-wide package installs.
- Stop ownership mandatory before exposing run capability; prove actual descendant process survival/cancellation and independent sentinel preservation.
- No remote computer capability. No extra model call for metrics. Verify source + isolated moved Portable with user Stop script.
- Preserve unrelated data, process routes, security and approval; no automatic execution on reopen.

### Phase A — native job owner
Files: src/native/NoriJobRunner.cs, tests/execution-job-runner.test.js.
- [x] RED with actual compiler and missing helper.
- [x] Implement suspended launch, assignment, close-kill, owner handle, argv and receipt.
- [ ] GREEN one-shot argv/stdio/nonzero exit, nested detached grandchild stop, add owner-loss test.
- [ ] Build-Execution-Runtime.ps1 compile helper and duplicate validated embedded Python base with independent package path; verify offline Node/Python availability.

### Phase B — workspace state and files
Files: src/core/execution-workspace.js, tests/execution-workspace.test.js.
- [ ] RED automatic relative Group/Session paths, scoped read/list/atomic script, exact SHA overwrite, traversal/junction rejection, run receipt and stdout/exit; no cross-group process access, no replay after restart.
- [ ] Core Service API: createExecutionWorkspace({store,projectDir,runtimeRoot,attachments}); tools metadata; prepare/invoke(gid,sid,name,args); hasProcess(gid,id), activeCount, close; runtime registry, managed script snapshots/paths and scope manifests; bounded durable logs, run statuses, exit evidence and job cleanup.
- [ ] Real Python and Node tests, nonzero, cancelled, long running and nested proc, publish exact SHA via existing output directory. Read-only evidence status on restart and no duplicate tools.

### Phase C — Core integration
Files: src/core/plugin-tools.js, src/core/agent.js, src/core/tool-outcome.js, src/server.js, docs and tests.
- [ ] RED scoped tool discovery and Ask/Allow; integrate exact sessionId and existing single-use approval; handle workspace process id in standard status/read/wait/terminate (no separate competing lifecycle). No need LocalComputer connector for exact workspace tool route.
- [ ] Core managed process events identify workspace_run_script; exact stop of chat attempt and shutdown lifecycle, upgrade/delete blockers, no implicit retry, direct MCP scoped permission.
- [ ] Add discoverable prompt hints, documented Workspace paths and outputs. Test via actual normal Chat with mock model and direct MCP; existing LocalComputer unaffected.

### Phase D — portable and actual Stop
- [ ] Build script adds pinned Python/compiled runner plus license/provenance documentation and files copied relative to current application root.
- [ ] Real nested process child→grandchild test in disposable copied/moved portable using actual public API/MCP; Stop-Nori.cmd graceful and forced fallback, independent unrelated sentinel and root folder move/delete.
- [ ] Full source suite, exact isolated candidate qualification, record evidence. Return verified outcome, no new GitHub publication until authorized.
