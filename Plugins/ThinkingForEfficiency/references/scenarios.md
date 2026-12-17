# TFE scenarios and evaluation

These are decision examples, not measured benchmarks.

| Situation | Preferred behavior | Avoid |
|---|---|---|
| One-off file rename | Use a safe direct operation and check the result. | Building a new utility for no demonstrated reuse. |
| Repeated report generation | Verify requirements, automate stable steps, test representative inputs and document upkeep. | Automating a changing or misunderstood process. |
| Recurring build error | Inspect logs, distinguish causes, test a root-cause fix and retain applicable evidence. | Endless identical retries or deleting tests to pass. |
| Expensive context | Retrieve relevant validated understanding and evidence; preserve unresolved effects and essential constraints. | Loading every tool schema or dropping critical details to save tokens. |
| Small model repeatedly fails | Use smaller verifiable steps, retrieve procedural guidance, switch strategies and use available tools. | Lowering the agreed quality, a blind retry loop, or declaring a count-based failure. |
| High-impact mutation | Maintain authorization, rollback and independent verification even if costly. | Treating safeguards as waste. |
| Casual exploration | Converse naturally; offer possibilities when helpful. | Turning every thought into a task or efficiency audit. |
| Larger model prepares tool knowledge | Test authorized tool usage in a safe setting; record versions, preconditions, evidence, failures and concise examples. A smaller model retrieves applicable notes and verifies actual outcomes. | Treating generated instructions as proven or transferring stale schemas as truth. |
| Smaller model prepares a larger project | Test representative mechanisms cheaply, preserve negative results and limitations, transfer validated findings; reassess scale-dependent assumptions. | Assuming toy-scale success guarantees production-scale behavior. |

## Investment check

When estimates are credible, compare total costs over the same scope and time horizon. For N similar uses, direct effort is approximately N times direct effort per use; reusable approach effort is setup + validation + maintenance + N times residual effort. Include compute, elapsed time, human time, risk, and opportunity cost separately where they cannot be sensibly combined. Unknown recurrence is a reason for a reversible pilot, not a fabricated break-even number. A saving is meaningful only at comparable quality and constraints.

## Behavioral acceptance scenarios

A capable application of TFE should preserve required tests and features; prefer direct execution for a trivial one-off; justify automation for repeated work with credible benefit; detect stale evidence before reuse; switch strategy after repeated identical failures; continue a feasible goal after rejecting an unnecessary optimization; avoid mandatory ceremony in casual chat; distinguish estimated from measured gains; maintain permission and uncertain-effect safeguards. For multi-model transfer, compare the same target model with and without verified preparation, count total preparation plus execution costs, and evaluate quality, completion, human intervention and failures. Use independent tasks to avoid merely memorizing a benchmark. No effectiveness claim follows from package validation alone.
