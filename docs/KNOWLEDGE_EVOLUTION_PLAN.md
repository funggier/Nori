# Nori Knowledge Evolution & Long-Horizon Autonomy — development plan

Status: authorized development, isolated branch feat/knowledge-evolution; base 6171518 (Ollama format recovery). Do not replace running installation. Preserve portable root, SessionGroup isolation, user Stop, existing tool permissions and effect reconciliation. No new default global time, attempt, tool or execution-round limits.

## Goal and acceptance criteria (CNX)
- Nori automatically learns reusable knowledge from meaningful conversation, research and actual success/failure evidence; no routine manual import or review. Distinguish active understanding, private workspace knowledge, shared transferable knowledge and raw evidence. A model-generated inference is not verified fact.
- Retrieval: no obligatory knowledge-first search; use current live state when needed. Relevant older knowledge must be retrievable; empty results must not encourage repetitive lookup. Measure useful retrieval, not merely record counts.
- Synthesis: adaptively select first principles, analogy, abduction, combination, induction and deduction; preserve source/conditions, counterexamples, hypotheses and revisions. Verify via authorized research/test; do not let synthetic claims self-confirm.
- Autonomous recovery: analyze failure, try alternative approaches, research, decompose or develop tools; retain original goal and resume it. No-progress informs a strategy change, not an automatic goal-level stop. Never replay uncertain effects or bypass a user denial. User Stop remains responsive.
- Research may run months/years under allocated resources; retain goals, hypotheses, experiments, negative evidence, viable avenues, cost and checkpoints across same-Session context rounds/restarts. End on verified success, user stop or no feasible avenue under actual constraints; waiting for resources is not proof of impossibility.
- Existing hotfix and tests remain intact; verify privacy, scoped storage, idempotence, restart, actual use and regressions. No running installation update before qualification.

## R0 baseline (observed)
Latest local hotfix worktree clean at 6171518; existing workspace-knowledge.js stores only Git and managed build/test receipts; server prompt loads recent receipts, and knowledge-ingestion automatic import exists but is invoked by an API operator action rather than the normal consolidation hook. Existing tool-experience captures schema-bound tool usage; reuse instead of duplicating. Data/Global in the v0.39.0-named installation listing has memory.json and ToolExperience, no workspace-knowledge.sqlite at inspection; actual active Data path/DB counts not established. Current Core continuation stops on repeated trace/outcomes even with a legitimate change of hypothesis; safety and fresh-context fit gates are distinct.

## EVO plan reviews (three design refinements; not three completed runtime implementations)
| Round | Target weakness | Change vs prior/R0 | Evidence/selection |
|---|---|---|---|
| R0 | Original discussion proposes acquisition, reasoning and persistence | Broad conceptual architecture | Source baseline above; no measurements |
| R1 | Duplicate storage, unconditional lookup, ungrounded learning | Reuse Workspace SQLite/EpiWeave and consolidation hook; capture source-linked private candidates, search only when relevant; explicit provenance/status | Compared with R0 and best R0: removes unnecessary extra store/inference and global leakage path; select R1 provisionally; runtime not yet verified |
| R2 | R1 learns but cannot reliably generalize or recover | Separate hypotheses from evidence; six adaptable methods; outcome feedback; strategy switching instead of arbitrary stop; keep effect fences | Compared with R1 and R0: covers failure/negative evidence and synthetic loops; select R2 provisionally; model behavior unknown |
| R3 | R2 lacks long-horizon resilience and qualification | Durable cursors/checkpoints, experiment and resource ledger, recovery/Stop, incremental historical migration, tests and rollback; separate per-operation timeout from goal duration | Compared with R2/R1/R0: adds restart and user controls and explicit acceptance gates; select R3 as plan; runtime metrics not comparable/not yet measured |

AR: L2 for cross-module design; L3 before live migration/promotion. Use focused tests for isolated modules, escalate on contradictory results or unresolved effects. EVO design selection does not certify implementation; repeat comparative test rounds at each milestone.

## Implementation sequence
P0 Baseline: latest clean worktree, identify current hooks, existing controls and real Data source; preserve commit 6171518.
P1 Acquisition/retrieval vertical slice: extend Workspace Knowledge with scoped source-linked reusable candidates; integrate with normal Understanding consolidation (no extra inference for routine turns). Dedupe, safe excerpts, no automatic cross-group sharing; retrieval with explicit relevance query. Preserve receipt APIs. Verify no hallucinated source, empty extraction, duplicate, group isolation, disabled, restart, and Thai search.
P2 Durable acquisition: event cursor/queue for actual tool evidence, research and long-running checkpoints, incremental backfill of old conversations/understanding; failed or interrupted extraction resumes; quarantine sensitive inputs. Distinguish direct observation, reported, hypothesis and independently verified.
P3 Consolidation/transfer: semantic dedupe and temporal revisions; structured problem/conditions/method/outcome/limitations; feedback on actual reuse; selective promotion to global EpiWeave under configured sharing policy. No self-confirming evidence. Reuse existing EpiWeave receipt/generation fences. Test conflicts, invalidation and independent sources.
P4 Adaptive synthesis: method selection, linked hypotheses, analogical mapping limitations, experiments/counterevidence; no mandatory six inference passes. Idle research only within user-authorized scope and resource policy. Compare quality and inference cost.
P5 Recovery: classify failure vs uncertain effect, progress as evidence/strategy change; adaptive recovery and source-linked continuation across context without default stop ceiling. Explicit operator limits and user Stop respected; preserve refusal, safety, fit and checkpoint gates. Test repeated failures followed by different successful strategy, denied/uncertain effects and context renewal.
P6 Long-horizon research: durable goal and experiment/negative-results ledger within Understanding Core; restart/resume with current authorization and user Stop, display useful progress/resources and conditional exhaustion; no new user-managed Task. Test process restart, model changes, cancellation, loss of resources and long simulation.
P7 UI/portable: workspace knowledge view, evidence/provenance/status, transparent capture/retrieval metrics and configuration; dark theme, relative paths, existing data migration and backups.
P8 Qualification: focused, full regression, real local model, relocated Windows portable, realistic multi-session knowledge reuse/long-run tests; compare R0 and all candidates. Release/deployment separate, no unverified claims.

## Current implementation ledger
- R0 inspected latest source and created isolated worktree; P1 is first implementation. Subsequent milestones remain pending until actual evidence is recorded.

## Implementation checkpoint — 2026-12-17
Selected candidate 80dc043 (descends from Ollama recovery 6171518), no production deployment, no release.
| Increment | Parent | Observed result | Comparison with R0 and preceding candidates |
|---|---|---|---|
| R0 6171518 | — | Existing receipt-only Workspace store; 353/353 earlier suite recorded in Understanding R88 | Historical baseline, different test set |
| I1 5a91549 | R0 | Automatic private reusable hypotheses during existing semantic pass, evidence quote validation, focused query, no automatic receipt injection in Core mode. 44/44 focused after correcting restart fixture expectation (proc-1797488408257-27) | Adds learning/retrieval absent in R0; no extra inference call in fixture; real model usefulness/cost unknown |
| I2 7223a15 | I1 | Durable scoped tool-metadata inbox incl failure, no raw args/output, atomic acknowledgment only for fully accepted extraction, 32/32 (proc-1797488833516-28) | I1 coverage retained; adds restartable actual receipt learning not present in R0/I1; tool metadata is not complete experimental evidence |
| I3 80dc043 | I2 | nori_change_strategy with method/reason/experiment and durable handoff, no newly settled receipts required for novel proposal, duplicate/uncertain-effect/fit gates, 49/49 incl 15 distinct strategy rounds and HTTP Core (proc-1797489089676-30) | All earlier functions retained; real model decision quality and multi-month/restart autonomy unverified |
| I3 full regression | I3 | First run 357/359 (proc-1797489227233-31); two WebAccess failures with missing jsdom dependency. Matched package-lock SHA256, copied only ignored dependency folders from hotfix worktree (no runtime data); second run 359/359 exit 0 proc-1797489296803-32 | Full current test suite passes; earlier counts differ in coverage, not a latency or knowledge-quality measurement. No release qualification. |

### Remaining work, ordered
- P0 source verified, live data location and counts still require read-only runtime verification.
- P1 scoped candidate acquisition/search implemented and tested, but semantic recall quality with actual local models and stronger privacy screening remain open. Learning uses existing EpiWeave enablement; source quotes validate provenance, not truth.
- P2 partial: receipt inbox is durable and scoped; actual tool outputs/research evidence, conversation learning outbox across failed persistence, historical backfill and lifecycle-aware retention still needed.
- P3/P4 pending: verified semantic relations, cross-Group promotion, conflict/invalidation, synthesis with six reasoning methods, automatic discovery and independent validation. Strategy methods are not a complete Knowledge Evolution engine.
- P5 partial: new strategy continuation works with distinct specific proposals; redundant control still pauses and actual unresolved effects, resource/fit issues remain guarded. Full autonomous recovery across provider faults, experiment outcomes and model decisions requires further work.
- P6 pending: durable research goals/experiment lineage beyond the current interaction, restart/resume, exhaustion reporting, resource accounting and user controls.
- P7/P8 pending: UI, historical migration, real-model acceptance, resource/latency measurements, Windows portable packaging/qualification. Existing production remains unchanged.

## EVO follow-up — R0 + five refinement cycles (2026-12-17)
Baseline R0: clean 34c745e, prior full suite 359/359. Scope preserved; staged vertical slices selected using ThinkingCNX, ThinkingAR, ThinkingEVO and the local ThinkingDesignForGrowth SKILL.md (small extension seams, real entry paths, compatible migrations).
| Candidate | Parent | New observable coverage and comparison with previous/baseline/best | Verification |
|---|---|---|---|
| R0 34c745e | — | Private hypotheses and tool metadata inbox; no durable dialogue backlog or historical scan; explicit no-progress termination still present | 359/359 historical baseline |
| R1 f8ff4c2 | R0 | Adds recovery of unreviewed dialogue and paged historical backfill, reusing consolidation call; R0 scoped retrieval preserved | 5/5 proc-1797489876093-33 |
| R2 8ca058a | R1 | Adds real terminal process exit outcome and validated Git receipt, atomically with receipt storage; R1 dialogue path retained | 19/19 proc-1797489994737-34 |
| R3 2dd3142 | R2 | Adds six selectable synthesis methods, scoped parent lineage and falsifiable proposed test; distinct message-source roots do not prove independent corroboration. R1/R2 sources retained; no synthetic claim marked verified | 8/8 proc-1797490185205-35 |
| R4 db8de40 | R3 | Removes no-progress-only termination, adaptive feedback for redundant control and fresh-context continuation under pressure; preserves unresolved-effect, permission, context-fit and Stop fences | 46/46 proc-1797490363239-36 |
| R5 71dd8a9 | R4 | Prevents acknowledgement of unselected sources when extraction output saturates, drains old pages before further backfill; R1–R4 functionality retained | 10/10 proc-1797490519801-37 |
| R5 full | R5 | Full source regression 366/366, exit 0. All earlier suite tests pass after intentional adaptation of no-progress contract; seven additional tests. No measured model accuracy/latency comparison | proc-1797490565005-38 |

Selection: R5 is the best verified source candidate of these rounds; retain cumulative changes. Focused suites differ in coverage and counts are not comparable performance measurements. Full suites compare coverage/regression, not real model reasoning quality.
Remaining: real model learning/recall and synthesis quality, automatic independent experimentation/claim verification, safe global transfer and contradiction/supersession, general tool/research evidence beyond validated receipts, durable research goals/experiment history across restart, actual resource accounting/UI, provider-format and irreducible context recovery, portable packaging and live-data qualification. Backfill is incremental on ordinary consolidation and not an independent always-running process; source capacity is bounded per pass. No automatic global sharing, no release, no change to production.

## DFG integration and next provenance refinement (2026-12-17)
- b142ffd: imported DFG verbatim, four Thinking Skill aliases, WorkingMindset integration, portable source overlay. Full source 367/367 (proc-1797495380229-40). d541da2: dedicated Chromium Understanding Core test passed (proc-1797495458259-41). Legacy chat-first fixture timed out waiting for mock answer after successful picker assertions. No production/release.
- Next P3/P4 slice: canonicalize repeated tool-capture source roots by broker action identity, with journal fallback, and include the earlier proposed falsifiable test in related synthesis context. Distinct roots still do not certify independent evidence or semantic truth; all candidates remain hypotheses. Focused learning 11/11 after change; full source regression 368/368, exit 0 (proc-1797495648389-42).

## Unified adaptive thinking — 2026-12-17
Re-read OngoingUnderstanding revisions 102 and 106. R102 authorizes complementary CNX/AR/EVO/DFG Skill-only integration with canonical IDs, short aliases and independent Group controls. R106 requires Lightweight by Default, Powerful on Demand. Baseline 4ddee9c already includes DFG/aliases and provenance refinement, 368/368 recorded.
- One existing Understanding lifecycle: compact selection hints for enabled reasoning lenses at pre-action Analysis and live steering. Full Skills remain independently discoverable/explicitly mentionable in Action; no new inference pass or authority. WorkingMindset off disables automatic hints. CNX preserves goal, AR depth, EVO comparative improvement, DFG extensible usable slices.
- Conservative greeting-only fast path defers optional learning and historical/synthesis payload, while ordinary Understanding consolidation remains mandatory. Attachments, unresolved effects, tool activity, continuation, truncated user sources or older pending dialogue prevent deferral. Previously queued sources remain available for substantive turns. Not a general intent classifier; no measured real-model token/latency benchmark yet.
- Focused 48/48 (proc-1797496262364-43), additional end-to-end refiner and policy tests 14/14 (proc-1797496330035-44), final full source 371/371 exit0 (proc-1797496345574-45). Three additional cases vs 368 baseline. No portable package, release, deployment or real-model performance measurement. Remaining Knowledge Evolution verification/transfer, long-horizon experiment/restart/resource state and broader adaptive context budget unchanged.
