# ThinkingAR + ThinkingCNX: optional composition protocol

ThinkingAR is an independent skill, not a mandatory dependency for ThinkingCNX. ThinkingCNX is also independently usable. Installing both does not technically guarantee both will activate; selection and invocation depend on the host. Explicitly ask for both if the task merits it.

## Ownership contract

| Concern | Owner | Support |
| --- | --- | --- |
| User goal and scope | ThinkingCNX | ThinkingAR must not reduce requirements |
| Acceptance criteria | ThinkingCNX | ThinkingAR recommends verification strength |
| Reasoning depth | ThinkingAR | ThinkingCNX applies the selected depth |
| Evidence quality | Shared | CNX records status, AR recommends rigor |
| Action and tools | ThinkingCNX | AR recommends safer sequencing |
| Escalation/de-escalation | ThinkingAR | CNX responds to new evidence |
| Completion decision | ThinkingCNX | AR checks whether verification intensity is enough |

## Lightweight exchange

At key transitions, AR can provide:

- Tier: L0/L1/L2/L3
- Reason: a fact about uncertainty or consequence
- Next evidence: the most discriminating check
- Reassess after: a test, new observation, change of impact, or checkpoint

This is a **conceptual policy exchange**, not an MCP tool call, shared memory, scheduler or runtime integration. The agent can apply both instructions within a single task if both skills are loaded.

## Mapping to nine CNX stages

- **Goal:** AR establishes consequences and mandatory risk floor without redefining success.
- **Understanding + Knowledge:** AR chooses how broadly to inspect and how many hypotheses to test.
- **Self + Capability:** AR asks whether a proposed action is grounded and possible with actual tool access.
- **Confidence:** AR increases evidence requirements as impact or uncertainty rises.
- **Plan:** AR scales checkpoints, test coverage, rollback/stop conditions.
- **Action:** CNX executes; AR revises depth only when new evidence justifies it.
- **Reflection:** CNX verifies completion; AR recommends further investigation or de-escalation based on actual outcomes.

## Example

User: A virtual audio cable installs but recording receives silence.

CNX: Success means a measurable signal sent to the playback endpoint arrives at the paired recording endpoint.

AR: L2 Deep initially; cross-component uncertainty: registration, endpoints, sample formats, buffer exchange.

CNX: Inspect driver pairing and enumerate endpoints, instrument test tone path, verify measured samples.

AR: Escalate to L3 only before consequential kernel driver installation or system-wide mutation. Keep high-impact safety controls active until validated.

CNX: Report measured result; if capture still silent, mark incomplete and update hypotheses.

## Guardrails

- Do not duplicate nine CNX headings under AR.
- Do not let AR turn risk into a new goal, or CNX treat AR tier as a completion label.
- Do not claim that a skill can invoke another skill, control hidden chain-of-thought, or change the host's actual inference budget.
- Use only authorized tools and inspect the real environment before modifying it.
- The user's explicit task requirements outrank optional workflow optimization.
