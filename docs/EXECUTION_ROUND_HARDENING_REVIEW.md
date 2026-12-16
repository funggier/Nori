# Execution round hardening — follow-up review

Baseline R0: published v0.37.0, ec50290. Goals: preserve same-session continuation, original authorization, verified checkpoints, no duplicated effects; accurate live context including reconnect; do not claim incomplete work is complete. Isolated worktree only. No new release or production deployment authorized in this follow-up.

## ThinkingCNX / ThinkingAR / ThinkingEVO ledger

| Round | Candidate / evidence | Compared with predecessor and R0 | Selection |
| --- | --- | --- | --- |
| R0 | ec50290; prior 305/305 source tests. New length-limit tests 0/3; reload test later fails on R1, where reconnect path is unchanged. | Reference, no claim of complete coverage. | Baseline |
| R1 | b5a66b3: preserve Ollama length finish reason; drop incomplete tool calls; agent renews only on verified context pressure, otherwise pauses; Chat Completions no-tool length case also preserved. New 3 tests fail before fix, focused 22/22 after. | Better than R0 on truncated structured agent results; ordinary continuation tests remain green. | Retained |
| R2 | 2149c97: scoped live usage on ticket GET and reconnect polling; Chromium reload fixture times out before fix (proc-1797433375939-176), passes afterward (proc-1797433397776-177). | Adds recovered UI updates without changing R1 behavior. No benchmark of polling overhead. | Retained |
| R3 | Estimate actual serialized tool definitions alongside prompt, retained inputs and analysis; keep 25% headroom rule and avoid treating multimodal estimates as exact. New 8K context fixture failed before fix and passes after; focused 20/20. Full 309/309, exit 0 (proc-1797433487471-178). | Better than R2/R1/R0 for identified fresh-prompt budget scenario; full source regression includes original 305 tests and four new cases. | Selected local candidate |

All comparisons are based on observed tests, not invented scores. Earlier focused suites have different coverage; no latency improvement is claimed. The reload fixture exercises real Chromium with a simulated model backend. No new provider live benchmark, portable packaging qualification or semantic memory compaction was performed. Output-limit handling tested for structured agent path, not every plain-chat/provider combination. Prompt counts still approximate and dynamic provider overhead may differ; the 75% fit gate is conservative. A future release should qualify the exact package and test sustained real-model workloads. Published v0.37.0 remains unchanged.
