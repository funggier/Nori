# ThinkingAR depth selection policy

## Decision dimensions

Judge each dimension qualitatively, without fabricated scores:

| Signal | Lower depth | Higher depth |
| --- | --- | --- |
| Clarity | Specific, observable task | Ambiguous goal or conflicting requirements |
| Evidence | Direct, current, adequate | Missing, inconsistent, stale or disputed |
| Dependencies | Local, one component | Multiple layers, integrations, runtime state |
| Novelty | Familiar and well tested | New, nonstandard or poorly documented |
| Consequences | Low-impact, reversible | High-impact, sensitive or irreversible |
| Failures | First attempt, good feedback | Repeated failures or silent errors |
| Verification | Obvious observable output | Needs multi-layer or real-world tests |

**Default rule:** Start L0 for clear low-risk requests; L1 for one uncertainty; L2 for interacting uncertainties; L3 for consequential actions. Never substitute impact for uncertainty: an apparently simple destructive change is still L3.

## Expected work at each level

### L0 Quick
- Direct answer, minimal calculation or one safe action.
- Validate essential facts only; avoid ceremonial work.
- No formal plan or ledger unless requested.

### L1 Focused
- Identify the decision-changing condition.
- Inspect the most relevant source, test or artifact.
- Make a bounded change, compare observed result with expectation.
- Report residual uncertainty only if material.

### L2 Deep
- List a small set of **competing, falsifiable** hypotheses.
- Prioritize tests by discriminating value, cost, and risk.
- Identify system boundaries and multiple likely failure points.
- Use checkpoints and end-to-end verification.
- Revise the hypothesis on contradictory evidence.

### L3 Critical
- Explicitly identify affected assets, permissions, and reversible vs irreversible steps.
- Verify backup/rollback where applicable; stop on missing prerequisite.
- Prefer staged tests with blast-radius containment and clear expected observations.
- Add independent checks where feasible: pre/post state, logging, monitoring, validation by a different measurement.
- Explicitly report remaining risk and unverified claims; escalate approval before consequential actions when required.

## Escalation triggers

Escalate on: unexpected side effect; contradictory evidence; hidden integration; repeatedly failed test without learning; significant security/privacy/safety implications; unacceptable uncertainty about a critical step; the user's explicit request for more scrutiny.

At L3, if authority or rollback requirements cannot be met, **stop the risky mutation**, not all useful read-only analysis.

## De-escalation triggers

De-escalate when: a discriminator is resolved by real evidence; remaining work is routine; the observed system aligns with a robust explanation; a heavy process is no longer adding value.

The risk floor remains until the high-impact action is complete and checked. Do not downgrade simply because a plan looks straightforward.

## Stop and reporting rule

Stop researching when marginal evidence would not change the action or conclusion, and the goal is sufficiently supported. Stop execution when the acceptance criteria are verified, a real blocker prevents further action, or a risk gate requires approval. Distinguish completed, unverified, partial, blocked, and failed outcomes.

The tier is a **planning and verification heuristic**, not a switch for internal model inference effort, a promise of more computation, or an assurance of correctness.
