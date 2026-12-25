# Nori v0.45.13 — Duplicate Reply และ Response Timing

## Release identity

- Version: `0.45.13`
- Release type: stable patch release
- Feature baseline: `3ab43ade529ff9467c4e5353d70701ad8a1a4e5b`
- Target: Windows x64 Portable

## การเปลี่ยนแปลงหลัก

### Duplicate Assistant Reply

- เมื่อ Final content ตรงกับ Assistant Milestone ของ `chatTicketId` และ `chatAttemptId` เดียวกัน ให้เลื่อนสถานะ Message เดิมเป็น Final โดยรักษา Message ID และ `createdAt` เดิม
- รวม Attachments และ Final metadata กลับเข้า Message เดิม รวมถึง Thinking, Activity link, Work Progress และ Ticket identity
- ถ้า Final content แตกต่างจาก Milestone ให้เก็บทั้งสองข้อความตามเดิม เพื่อไม่ตัดข้อมูลใหม่ทิ้ง
- Client นำ Bubble ของ Milestone เดิมกลับมาใช้เมื่อ Final อ้างถึง Message ID เดียวกัน
- แยกการตรวจสอบ Duplicate request, Duplicate persistence และ Duplicate DOM rendering ด้วย request/ticket/attempt/message identity

### Conversational Inference

- ไม่ส่ง `nori_publish_response` สำหรับเจตนาสนทนาทั่วไปหรือการยกเลิก เมื่อสามารถจบคำตอบได้โดยตรง
- ยังคง Milestone publishing สำหรับงานที่ต้องลงมือทำ การขอ Answer-first และงานที่ยังดำเนินต่อ
- ไม่เปลี่ยน Analysis/Action/Consolidation lifecycle โดยไม่มีหลักฐานการวัดเพิ่มเติม

### Response Timing

- แสดงเวลาที่ผ่านไประหว่าง Turn กำลังทำงาน และบันทึกเวลารวมเป็น milliseconds บน Assistant Message เมื่อเสร็จ
- แสดงเวลาแยกตาม Model Generation Round ใน Transcript และคืนค่าจากประวัติเดิมหลัง Refresh หรือเปิด Session อีกครั้ง
- วัดด้วย monotonic `performance.now()` ไม่บันทึก process-relative timestamp
- รวม Provider retries ที่เกิดใน Round เดียวกันเป็นเวลา Round เดียว พร้อมแสดงจำนวน Model calls เมื่อมี retry
- วัดทั้ง Agent loop และ Tools-OFF/direct Chat โดยแยก Model generation time ออกจากเวลารวมของ Turn
- บันทึก `durationMs` และ `modelRoundTimings` ใน Final Assistant Message และ Milestone snapshot; การ Promote Milestone จะอัปเดต metadata บน Message identity เดิม
- Message เก่าที่ไม่มี timing metadata ยังคงอ่านได้ตามปกติ

## Verification

- Source full suite: **553 tests, 551 passed, 0 failed, 2 skipped**.
- Packaged Portable regression set: **65/65 PASS**.
- Group Files Browser Acceptance: **10/10 PASS**.
- Browser Safe Suspension E2E: **1/1 PASS**; pending Ask approval, Pause checkpoint, no mutation dispatch, and recovery after Core reopen.
- Execution Context / Model UI smoke: **PASS**; live context and Understanding usage render during generation and update after completion.
- Agent generation timing, provider retry aggregation, direct Chat timing stream and persistence regressions: **PASS**.
- Duplicate milestone promotion, attachment/metadata merge and conversational inference regressions: included in the source full suite and **PASS**.
- Node syntax checks: `src/core/agent.js`, `src/server.js`, `web/app.js`, and the browser acceptance test files: **PASS**.
- `git diff --check`: **PASS**.
- Packaged Node.js 24.18.0, SearXNG, Attachments Runtime, full Chromium and Headless Shell offline launch checks: **PASS**.
- Portable ZIP extraction, DPAPI credential/ACL round-trip, Start/Status/Stop, health/version identity, duplicate-instance protection, relocation to a path with spaces, restart and alternate LAN launcher: **PASS**.
- Relocated runtime confirmed LocalComputer, five Skill-only plugins, OngoingUnderstanding SQLite hash verification, CreativeApps location persistence and WebAccess SSRF protection.
- Portable API health reported version `0.45.13`. Portable ZIP contains no private Data, local configuration or credentials.
- Test Runtime v0.45.12 at Port 8890 had response timing deployed and its authenticated health, version, instance root and served JS/CSS checked at the Revision 324 checkpoint. Port 8898 was not touched.
- Visual confirmation by the user after reloading their own browser remains separate from automated UI smoke tests.

## Release assets

- `Nori-v0.45.13-Portable-Windows-x64.zip` — Windows x64 Portable package (**562,937,201 bytes**).
- `Nori-v0.45.13-document.zip` — documentation, plugin skills and license bundle.
- `Nori-v0.45.13-SHA256.txt` — SHA-256 checksums for both archives.

## ขอบเขต

- Release นี้ไม่ Deploy ทับ Runtime ใดโดยอัตโนมัติ
- ไม่เปลี่ยนหรือเขียนทับ Release/Tag v0.45.12 และประวัติย้อนหลัง
- ไม่อ้างว่า UI deduplication ลด Native model tokens; การวัด Token usage ยังคงแยกจากการนับ Message persistence
- Total Turn duration รวม Understanding Analysis, Model generation และ Lifecycle consolidation ที่เกี่ยวข้อง ส่วน Model round duration วัดเฉพาะการ Generate ของ Model

## Preservation

- Previous release/tag `v0.45.12` และทุก Release/Tag ก่อนหน้ายังคง immutable
- ไม่มีการเขียนทับ Release assets หรือย้าย Tag เก่า
