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


## Second refinement sequence (R4–R6)

R3 (1adf032) remains the immutable baseline for this second sequence; ec50290 remains the published baseline for the complete six-cycle comparison. All earlier selected behavior is retained.

| Round | Candidate and evidence | Comparison with prior/best and all earlier rounds | Selection |
| --- | --- | --- | --- |
| R4 | 8f243a0: propagate plain-chat finish reason, preserve partial output as paused, support Responses max_output_tokens without executing incomplete calls. Two initial new tests failed; expanded focused 29/29 on recovery. | Extends R1's structured-agent truncation handling to plain Chat and Responses; retains R2 reconnect and R3 budget. Does not implement automatic continuation for plain Chat. | Keep |
| R5 | 5568046: recheck Ollama runtime window across invocations and prior renewals; no stale cached threshold skip. Simulated shrink 32768 to 16384, two renewals, one settled mutation, no stale next proposal, persisted/live window correct. Focused 28/28. | Improves R0–R4 on dynamic window scenario; first test variant correctly paused on no settled progress, revised fixture includes proper broker discovery and authorized settled change. Additional runtime lookups add overhead; no latency measurement. | Keep |
| R6 | Budget-aware optional result excerpt selection, latest retained preferentially, original system/Understanding/user input, handoff, receipt identity and verified checkpoint retained. New adaptation test initially failed; 3/3 targeted including irreducible pressure and full-fit preservation. Source 317/317, exit 0 (BConnect proc-1797435009330-1). Real Chromium live reconnect passed (proc-1797435039045-2); Understanding UI passed after fixture honored explicit bundled browser path. | Improves R0–R5 when only optional result excerpts exceed the fresh-round budget. Still pauses if essential input does not fit; no semantic compaction of persistent Understanding or claimed exact tokenizer. All earlier tests included in source suite. | Selected local candidate |

R4–R6 completed after recovery from interrupted session and a transient LConnect connection failure; BConnect verified the same worktree. The browser test failure was a fixture path override, not a demonstrated production defect; the same fixture passed after using the verified existing browser runtime. No package built, no new version or remote push, no production deployment. Provider scenarios simulated; no sustained real-model performance benchmark. The source suite now contains 317 tests versus 309 at R3 and 305 at R0.


## Comprehensive qualification and additional refinements (R7–R11)

| Round | Changes and observed results |
| --- | --- |
| R7 | 46d2ae5: checkpoint write/readback failure, hash mismatch, backup failure, access changes, unknown window, unsettled effects, stop, and no-progress fault injection. Two initial failures corrected; focused 32/32. |
| R8 | bc0fe51: preserve complete core requirements and decisions in large Understanding previews, mark omission, provide exact bounded revision/query-bound pages. Real SQLite and agent tests 7/7. |
| R9 | 40e8cc8: reject length-limited analysis before action and defer incomplete consolidation even if JSON parses; preserve provider terminal contract and discard incomplete tool calls. Three new baseline failures corrected. |
| R10 | ead6c7f then 831e56c: acknowledge duplicate continuation control once without effects; stop repeated no-progress; withhold continuation tool advertisement until new settled progress; 14 simulated renewals / 14 distinct simulated effects in one Session. Real Ollama explicit renewal test initially paused three times, then passed with final gate (proc-1797436510133-9, 108143 ms, one real renewal, native 4889/32768, completed, verified checkpoint). |
| R11 | User-requested reusable procedural tool memory. Current schema/description/skill/version/risk fingerprint; aggregate parameter names/types, stable prior tool and successful broker-call count; no raw arguments/results or secret values. CreativeApps scope bound to Group. Actual Windows read, cross-Session HTTP, restart, deep relocation, stale schema/description/skill/risk, denial and group isolation tests. |

Real qwen3.5:4b Understanding cross-Session smoke passed (proc-1797435776347-3, two turns 47.142 s and 49.675 s, revision 2, two backups). It volunteered unrequested platform/language proposals; no universal semantic accuracy is claimed. Initial 332-case regression under concurrent model load and TEMP inside allowed root yielded 329/332; two Windows host scope fixtures passed when TEMP was outside allowed root. Exact 831e56c portable ZIP (492184923 bytes, SHA256 d49dc6330199da864befed058cb682a7ffb3f5ff3a76dc7789353928e2062e62) moved suite 334/335, then isolated A/B supervisor 3/3 passed. The recurring A/B fixture startup budget is raised only in the intentional-crash test to distinguish actual crash from scheduling timeout; production supervisor timeout unchanged. R11 adds six source tests including actual Windows LocalComputer read and HTTP integration. Final candidate requires exact package qualification. No new release, push, production deployment, or hosted-provider real credential tests are implied.
