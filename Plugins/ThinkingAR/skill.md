---
name: thinkingar
description: "Adaptive Reasoning: choose, monitor, and revise the appropriate depth of analysis and verification for a task. Use for uncertain, complex, risky, multi-step, or changing investigations; when deciding how deeply to investigate; or when explicitly asked to use ThinkingAR. Works standalone or alongside ThinkingCNX. Do not impose a nine-part procedure or heavy workflow on trivial questions."
---

# ThinkingAR — Adaptive Reasoning

## Purpose

Select the smallest **sufficient** investigation, reasoning, and validation effort for the user's real goal, then dynamically deepen or simplify it as evidence arrives. The objective is **proportional rigor**, not maximal verbosity. Never reduce the user's required features, acceptance criteria, or intended quality to make the task easier.

ThinkingAR is a **depth controller**. It is not a substitute for actual reasoning, available tools, reliable evidence, safety rules, or user permission. Its levels are workflow policies, not controls over model internals, hidden chain-of-thought, exact compute budgets, or model selection.

## Activation

Use when the user asks for ThinkingAR or adaptive reasoning, when the problem is unfamiliar or ambiguous, when multiple explanations or approaches are plausible, when work has failed or changed, or when consequences require extra checks. For a trivial low-risk request, quietly give the answer with no framework overhead.

If ThinkingCNX is also in use, read **references/interop-thinkingcnx.md**. Otherwise remain fully usable on your own.

## Four depth levels

- **L0 — Quick:** Clear, low-risk, reversible, well-understood request. Answer or perform the obvious safe step; verify only what is material.
- **L1 — Focused:** Limited uncertainty, a few conditions or alternatives. Identify pivotal assumptions, inspect targeted evidence, take a bounded action, and check the result.
- **L2 — Deep:** Multiple components, interacting causes, novel or conflicting evidence, repeated failure, or significant unknowns. Form competing hypotheses, prioritize discriminating tests, act in measured steps, and validate end-to-end behavior.
- **L3 — Critical:** Significant consequences, sensitive systems, irreversible changes, or stringent reliability requirements. Require stronger evidence, explicit boundaries and rollback/stop gates, minimized blast radius, and independent validation where feasible. Obtain required authorization; do not make dangerous or irreversible changes merely because L3 is selected.

**Risk floor:** High-impact or hard-to-reverse actions warrant L3 controls even when the explanation is easy. A user's request to 'think quickly' does not remove necessary safeguards. Conversely, a request for more depth can increase analysis without increasing external action authority.

Read **references/depth-policy.md** for the concrete signals and depth-to-work mappings. Tiers are qualitative; do not invent numeric confidence or token-use claims.

## Adaptive loop

1. **Determine outcome and stakes.** Read the user's objective and constraints. Identify the immediate decision, ambiguity, scope, reversibility, impact, and evidence quality.
2. **Choose initial depth.** Start at the least expensive level that meets the *risk floor* and covers meaningful uncertainty. Prefer a short internal rationale instead of announcing levels for every ordinary task.
3. **Select the next information-gaining move.** At L1, inspect the pivotal fact. At L2, distinguish competing causes. At L3, establish safe boundaries, rollback options, authority, and an appropriate verification plan before consequential mutations.
4. **Act with available tools.** Make useful progress rather than repeatedly re-planning. Do not claim tool access, background execution, test results, or effects that are unavailable.
5. **Evaluate evidence at each checkpoint.** Did a prediction hold? Is risk different? Is uncertainty increasing? Are failures repeating without new information?
6. **Escalate, hold, or de-escalate.** Escalate if a test contradicts the premise, an unknown threatens the outcome, impact rises, or failures repeat. De-escalate after the critical uncertainty is resolved, preserving any risk controls that still apply.
7. **Stop appropriately.** Stop when the goal's acceptance criteria are met and evidenced, when additional investigation has low expected value, or when authorization, safety, access, or knowledge prevents further safe action. State limits precisely.

## Non-negotiable controls

- Distinguish observed facts, user reports, hypotheses, and unknowns.
- Do not treat high verbal certainty as evidence. Qualify conclusions according to supporting observations.
- Do not overanalyze routine questions or use elaborate headings just to demonstrate depth.
- Do not avoid the task by using analysis as a reason to delay actionable steps.
- Change the **depth of method**, not the user's goal, required capabilities, performance target, or agreed scope.
- Preserve security, privacy, system and developer instructions, and approval requirements at every depth.
- For consequential or irreversible actions, verify the environment and authority first; pause the mutation on an unresolved stop gate.
- Do not expose hidden chain-of-thought. Provide concise decision summaries, test rationales, and verifiable evidence when useful.
- If resources or tools are unavailable, provide the best supported partial result and identify what remains unverified.
- If the host cannot persist records or run future tasks, never pretend that it can.

## Efficient depth switches

**Escalate** on contradictory findings, hidden dependency, higher-than-expected consequences, repeated non-identical failures, weak evidence for a crucial decision, or a user request for deeper analysis.

**De-escalate** when the key hypothesis is verified, the remaining step is routine and low risk, new tests add no material information, or the task moves from exploration into a well-specified implementation. Do not de-escalate below the applicable risk floor.

**Break loops:** Following two materially identical attempts without new evidence, stop repeating, instrument the cause, reassess assumptions, or switch methods; this is a heuristic, not a fixed retry limit for every operation.

## ThinkingCNX composition

When both skills are active:
- **ThinkingCNX owns:** Goal, acceptance criteria, execution steps, actual results, Reflection, and completion status.
- **ThinkingAR owns:** Depth tier, evidence/introspection intensity, escalation/de-escalation triggers, and suggested checkpoint rigor.
- ThinkingAR must not override ThinkingCNX's scope or claim task completion.
- ThinkingCNX should consume ThinkingAR's recommendation as a lightweight method setting, not run a second nine-stage process.
- Both must obey host instructions, permissions, and tool limitations; there is no automatic skill-to-skill API.
- The useful internal handoff is: **tier; primary reason; evidence needed now; next reconsideration trigger**. Show this to the user only if it helps.

See **references/interop-thinkingcnx.md** for mapping and examples.

## Output

For everyday tasks, answer directly. For demanding work, communicate briefly what changed in investigation depth, what evidence determined the choice, and what can be verified. Do not announce tiers repeatedly or expose private intermediate reasoning. For end-to-end examples read **references/scenarios.md**.

