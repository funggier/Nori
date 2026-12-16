# Nori execution rounds — implementation and release plan

Baseline: origin/main 7c06ca0 (0.36.0). Keep the SessionGroup, Session, active turn, user authorization, effect journal and attachment ownership stable across execution rounds.

## Acceptance and sequence
1. Replace live Core successor-session handoff with same-session checkpointed transcript renewal; verify hashes, preserve original request and receipts, abort/pending approval/uncertain effects fences, no automatic replay.
2. Keep legacy compatibility separate; Core must not automatically create a Session after a completed chat. Manual session creation remains available.
3. Expose live context estimates before provider invocation and during stream, reconciled with native usage when available. Count included Understanding separately (not entire disk memory); label estimates and unknown limits. Include tool schemas, messages and output where measurable. Scope to active chat and avoid stale updates.
4. Distinguish transient execution pressure from base Understanding/other prompt pressure. Preserve provenance; never discard necessary data just to fit. If verified fresh input cannot fit, stop with explicit cause rather than spin.
5. Test same-session repeated continuation, no duplicate mutations, stop, uncertainty, usage updates and isolation; run full regression suite. Review provider differences and attachments.
6. Update docs/config semantics and version, build portable package from verified base, run relocation and smoke tests, verify checksums, commit/push and publish only if gates pass.

ThinkingCNX: goal and observable gates above. ThinkingAR: deep for cross-component implementation, critical for release. ThinkingEVO: R0 baseline; R1 same-session state transition; R2 measurement and UI; R3 regression/edge-case hardening, compare each with baseline and previous best. No fixed number of execution rounds by default.

## Evolution and validation record

| Candidate | Change against previous and baseline | Evidence | Selection |
| --- | --- | --- | --- |
| R0 | v0.36.0, successor Session on live rollover, persisted native prompt counts | 7c06ca0, previous release | Reference |
| R1 | Same Session and original turn, no replay; removes automatic new Session in Core | Two renewals, two settled mutations in lifecycle HTTP test | Keep |
| R2 | Live usage and loaded Understanding estimate, native reconciliation, API persistence | Focused 20/20; source 302/302 with verified vendor dependencies; Chromium pass | Keep |
| R3 | Fresh-round headroom and pressure, zero-effect renewal, model-requested checkpoint, original Global Memory guard, late runtime resolution | Final source 305/305; model-requested handoff without native usage; no latency benchmark | Keep subject to portable qualification |

All rounds preserve the original request, tool authority and existing effect journal. The estimates are not tokenizer-accurate. Semantic completion and automatic reduction of an irreducibly large understanding are not guaranteed.
