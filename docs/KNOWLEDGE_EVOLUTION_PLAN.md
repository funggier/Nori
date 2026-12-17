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
