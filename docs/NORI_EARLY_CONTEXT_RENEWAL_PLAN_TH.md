# Nori Early Context Renewal and Productive Tools

**Goal:** Reduce repeated prompt evaluation and tool learning; preserve authorized work across execution contexts.

**Architecture:** Core owns the setting, measurement, safe checkpoint and next generation. Native/tool-discovery presentations remain projections of the same live broker; permissions and exact receipts never bypassed.

**Spec:** OUnderstanding nori R489–490; user direction 2026-12-28 06:01–06:04 ICT.

## Delivery order
1. Tool fast path: exact name queries return the exact current schema first, compact metadata and accurate capability descriptions at any window, all catalog pages still reachable. Evaluate typed native aliases for primary operations using live broker schemas, keeping generic discovery and execution. Record safe validation error codes/fields without payloads. Test malformed, disabled and changed schemas, no bypass, correct direct operation and fewer metadata rounds.
2. Context settings: add numeric Group renewal percentage in existing Context UI, managed continuation always ON, retain legacy default 85; validate range 30–85, explain that a fresh context may exceed low threshold. User can tune; 60% suggested for 32K CPU.
3. Core renewal: measure real completed native usage and conservative calibrated next-request growth after a batch, reserve for synthesis and generation; settle effect boundary, invoke bounded tool-free semantic handoff (goal, verified receipts, decisions, next experiment, uncertainty) using same provider, persist and read back with durable checkpoint before fresh execution. Preserve exact original user request/receipts; never re-dispatch a stale draft; explicit Stop and unresolved-effects become safe terminal reason. Prevent redundant renewal without a smaller fresh context.
4. UI: show last measured native and next estimated input separately, effective threshold, context epoch, actual model rounds, auxiliary handoff timing/usage. No fake tokenizer precision.
5. Verify RED/GREEN, focused integration, whole source and browser UI tests, actual isolated model benchmark compared in same settings (unless hardware/access prevents), no modification of existing runtime or user's paused website. Report meaningful work progress and provider prompt evaluation rather than time alone. No new release until directed.

## Evidence from v0.47.8
9 completed generations, 10th paused; 139816 total input tokens, 4821.443s promptEval vs 538.080s generation; last native 70.09% vs projected 119%; no renewal. Seven mkdir, one search, one write, one blocked write; actual broker execution under 5s. This is tool-interaction cost plus growing prompt, not proven model incompetence. 32K uses verbose context presentation (compact currently only <=12K). Real user website remains incomplete.
