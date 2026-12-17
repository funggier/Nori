# Exploratory Collaboration — Revision 111/112 integration

## Goal and scope
Nori is an Understanding-Driven Agent whose conversation may generate new research goals organically. Preserve natural dialogue, autonomous execution when actually authorized, scoped evidence and the existing user Stop/permission/receipt controls. Do not require a user-facing mode, Task, or ID. The full Knowledge Evolution and Long-Horizon Autonomy roadmap remains active.

## Architecture and acceptance
Use existing pre-action Analysis, WorkingMindset, Action/Interaction and grounded consolidation. Conversation itself can be the aim; the required nonempty Analysis goal field describes this aim without forcing a deliverable. Proposals stay unaccepted until user agreement in context. Past memory and analysis are not authorization. Use existing knowledge hypotheses, evidence receipts and on-demand skill routing. No additional model pass or database migration in this increment. The new instructions have a small prompt-size cost; real-model latency/token effects have not been measured.

## Comparative review (CNX + AR + EVO + DFG)
| Candidate | Change / evidence | Comparison and selection |
| --- | --- | --- |
| R0 ebe0262 (published 0.40.0) | Recorded full 371/371; rerun relevant focused tests 4/4 | Immutable release baseline; existing working mindset already distinguishes discussion from action, but pre-action Analysis and consolidation do not explicitly describe the collaboration continuum. |
| R1 47caf6f | New prompt regression failed against R0; initial fixture used an invalid empty goal, corrected to a conversational aim per existing schema; 5/5 focused tests | Adds explicit conversational goal and scope interpretation without schema change or new call; retain. Compared with R0, no loss in shared focused checks. |
| R2 3381e46 | Consolidation instructions retain useful exploratory threads; grounded tests distinguish proposals/user reports from authorization. 6/6 focused tests | Retains R1 and previous snapshot fields. Adds provenance tests, no schema/call changes. Keep over R0/R1. |
| R3 ad96c40 | Real local HTTP lifecycle with scripted mock model and broker; four messages, four Analysis and four consolidation calls, one mutation receipt only after agreement, no Task, no unresolved effect. Full 374/374 exit 0, proc-1797498746971-53 | Adds behavioral integration coverage to R2 without further runtime change; best verified candidate. Existing source tests retained, 3 new tests versus R0. Not a real LLM semantic evaluation. |

## Next increments
1. Real-model Thai/English exploration-to-agreement scenarios, including ambiguous agreement, corrections, changed goals, interruption and return to discussion. Use isolated test Data and safe mock mutation targets; compare R0 and candidate on same model, context and host. Track actual input tokens, TTFT, elapsed time, inference/tool calls and outcome quality. Do not mistake scripted mock choices for evidence of actual model judgment.
2. Independent evidence linkage and knowledge validation: distinguish reported user intent, proposal, hypothesis, observed receipt and independently corroborated finding; conflict/expiration/invalidation and scoped transfer to global EpiWeave. Do not promote AI output merely on repetition. Preserve lightweight on-demand retrieval.
3. Long-horizon research: durable hypotheses, experiments including failed attempts, resource accounting and restart recovery; no arbitrary default overall stop ceiling; preserve responsive Stop, authorized scope and uncertain-effect fences. Reuse Understanding/Knowledge persistence instead of user-managed Task machinery.
4. Qualify source, portable relocation, actual models and existing UI before any future publication. No production overwrite, push or release in this checkpoint.
