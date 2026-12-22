# Nori v0.45.8 — Core Lifecycle Review และ Provider Conformance

## สรุป

เพิ่มความสามารถในการตรวจสอบ Understanding Lifecycle และจัดการ Effect ที่ยังไม่ทราบผลผ่าน Nori Core โดยเปิดให้ ChatGPT-MCP ทำหน้าที่ External Intelligence/control channel ได้อย่างปลอดภัยและใช้ lifecycle contract เดียวกับ REST API พร้อมขยายการทดสอบความสอดคล้องของ Provider ทั้งสามตัว

## สิ่งที่เปลี่ยนแปลง

- เพิ่ม `nori_read_lifecycle` สำหรับอ่าน Lifecycle, unresolved Effects และ recent receipts ของ SessionGroup ที่ระบุแน่นอน โดยไม่เปิดเผย raw tool arguments หรือ secrets
- เพิ่ม `nori_review_effect` สำหรับ review Effect รายการเดียวผ่าน Core `lifecycle.resolve` โดยใช้ Effect UUID จริง, สถานะที่รองรับ และ evidence note
- เพิ่ม REST endpoint สำหรับ Effect review โดยยึด SessionGroup ID และ Effect ID จาก URL เป็น authoritative identity; ค่าใน request body ไม่สามารถเปลี่ยน target ได้
- ป้องกันการ review ระหว่าง SessionGroup มี Chat, summary, deletion หรือ rollover ที่กำลังทำงาน และป้องกันการเปลี่ยน Plugin Permission ระหว่างช่วง review reservation
- เมื่อ OngoingUnderstanding permission เป็น Ask ต้องได้รับ explicit confirmation ก่อน review
- รักษา Core-owned state transition, one-time resolution, foreign-Group isolation และ audit/evidence receipt semantics; `dismissed` ยังคงนับเป็น unresolved governance debt
- แก้ Chat Ticket outcome mapping ให้ `verification_incomplete` ถูกบันทึกเป็น paused outcome อย่างถูกต้อง
- เพิ่ม shared Provider/Core conformance tests สำหรับ Ollama, OpenRouter และ OpenCode โดยจำลองกรณี mutation เกิดขึ้นจริงแต่ผล tool สูญหาย จากนั้นใช้ independent SHA-256 readback เพื่อ reconcile โดยไม่ replay mutation

## Verification

- Full package test suite: 514 tests, 512 passed, 0 failed, 2 skipped; exit code 0
- Focused lifecycle / REST / ChatGPT-MCP tests: 69 passed, 0 failed
- Provider/Core conformance tests: 23 passed, 0 failed
- Portable package tests: 65 passed, 0 failed
- Browser E2E: 1 passed, 0 failed
- Bundled SearXNG runtime imports: passed
- DPAPI ZIP/Extract under the same Windows user: credential access restored and ACL re-hardened
- Credential envelope and MCP profile: no plaintext API key; Streamable HTTP profile verified
- Tunnel client 0.0.23: official binary hash and license materials verified
- Process tree stop, duplicate tunnel roots, startup launcher, instance-lock recovery: passed; unrelated Node process preserved
- Portable lifecycle acceptance: Start → Status → duplicate Start prevention → health/API checks → Stop → stale-state recovery → relocation to a path containing spaces → Start → Stop; `PORTABLE_LIFECYCLE_OK`
- Portable ZIP: `dist/acceptance-rev275/Nori-v0.45.8-Portable-Windows-x64.zip` (562,856,709 bytes)
- ZIP SHA-256: `49CB504A8CF8D36801C9C6E8002EA9A65FB62916B7E410ACB1F491082F443B54`
- Source and packaged `package.json` both report version `0.45.8`
- `git diff --check`: passed; only expected LF/CRLF normalization warnings

## ขอบเขตการส่งมอบ

Portable build acceptance ผ่านแล้ว แต่ยังเป็น release candidate ใน Source เท่านั้น ยังไม่ได้ commit, tag, install, deploy หรือ publish GitHub Release และไม่ได้แก้ไขหรือ restart Installed Nori Runtime v0.45.7