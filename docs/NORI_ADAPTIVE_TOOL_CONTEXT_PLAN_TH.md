# Adaptive Tool Context Implementation Plan (TH)

**Goal:** ลด Context ที่ไม่จำเป็นสำหรับการสนทนาทั่วไปโดยไม่ปิด/จำกัดการเข้าถึงเครื่องมือของโมเดล; หากต้องใช้ให้โหลดชุดเต็มเดิมทันที ไม่จัดหมวดหมู่เลือก schema.

**Architecture:** Core ใช้ Understanding Analysis เดิมเพื่อเสนอ `toolContext: deferred | full` (ไม่เพิ่ม model call); ถ้าไม่ทราบ/ต้องมีหลักฐานหรือดำเนินงานต่อ ใช้ full ตามเดิม. ใน deferred round โมเดลรับรู้ว่ามีชุดเต็มและเรียก internal metadata-only `nori_load_tools` ได้ทันที. Core เพิ่ม schema และคำแนะนำเดิมในรุ่นต่อไปของ same-turn transcript โดยคง original input/understanding/permission. ไม่เรียก broker ของจริงจาก draft ที่ยังไม่โหลด schema.

**Tech stack:** Node.js 24, existing Nori Core/provider adapters, existing runtime telemetry.

## Global constraints
- คง provider permission/operator policies, group/session isolation, continuity, recovery, live input, Stop, model metrics; model's choice is advisory and does not grant permission.
- ไม่เพิ่ม classifier model call; ไม่มีประเภทเครื่องมือย่อย; all native tools remain available after load and external MCP catalog unchanged.
- Preserve v0.47.5 release and test runtime; development on feat/adaptive-tool-context.
- No strict prohibition or permanently disabled route; deferred explicitly communicates access and callable control. If model invents a tool before schemas were sent, load full catalog, return metadata-only result, then require a fresh valid proposal. Do not dispatch co-proposed unknown calls.
- Guard missing/invalid analysis field -> full; explicit evidence, resume, recovery and live input that needs tools -> full. Once full, keep full throughout the interaction.
- Preserve system/user context; strip only tool-specific prose in deferred mode. Existing Core observes provider input/round timings and actual tool outcomes, no extra measurement model.

## Implementation and gates
- [ ] Test-first: analysis schema and normalized optional `toolContext`, safe fallback for missing/invalid/legacy and conflict with evidenceRequired. Implement and test.
- [ ] Test-first agent route: initial narrow `nori_load_tools` only, optional short system prompt; native actual tool catalog unchanged after load; no broker dispatch before metadata available; no authorization changes; no-tool response remains normal. Verify metadata call is not an external effect, no trace for load; live-input/length continuation keep correctness.
- [ ] Test-first HTTP Core: new analysis decision drives agent initial definitions and short context (not tool permission toggle); mock actual model calls for greeting/conversation, full work, deferred escalation, missing field, permission off, live input. Check observed input metrics and no extra classifier. Preserve model's ability to request tools explicitly anytime.
- [ ] Full source test suite (691 baseline), inspect diff and verify provider integrations/ChatGPT-MCP unchanged. Measure actual comparable greeting if isolated model runtime is available without disrupting user's work; separate mock evidence from actual provider timings. No release/push unless separately requested.
