# Nori v0.45.12 — Group Files Sidebar และ Popup

## สรุป

ย้ายการเข้าถึงไฟล์ที่ SessionGroup เป็นเจ้าของออกจากพื้นที่ Composer/Chat ไปไว้ใน Sidebar ใต้รายการ Session ของแต่ละ Group โดยรวมไฟล์แนบที่เก็บถาวรและไฟล์ที่สร้างไว้ใน Popup เดียว

## การเปลี่ยนแปลง

- เพิ่มรายการ **Group Files** ใต้ Sessions ของแต่ละ SessionGroup ใน Sidebar
- เมื่อเลือก Group Files จะแสดง Popup เดียวที่มีหัวข้อ **Archived Attachments** และ **Generated Files**
- โหลดรายการไฟล์จาก API ของ Group ที่เลือกโดยตรง ไม่ผูกกับ Session ที่กำลังเปิดหรือ Group ที่ active อยู่
- แสดงรายการ Preview และ Download ของ Archived Attachments รวมถึง Download ของ Generated Files ตามความสามารถเดิม
- ลบแผง Archived Attachments และ Generated Files ออกจาก Composer โดยสิ้นเชิง เพื่อไม่ให้ไฟล์ระดับ Group ปะปนกับข้อความแชท
- ปิด Popup แล้ว dispose attachment viewers เพื่อหยุด resource ที่เปิดอยู่ และป้องกันผลตอบกลับเก่ามาแก้ UI หลังปิดหน้าต่าง
- ไม่เปลี่ยน data ownership, Archive storage, API contract, Session deletion หรือ SessionGroup deletion semantics

## Verification

- Group Archive browser smoke ปรับให้ทดสอบ Group Files Sidebar/Popup, รายการไฟล์ทั้งสองประเภท, Preview/Download, การคงไฟล์หลังลบ Session และการแยกข้อมูลระหว่าง Groups
- Source full suite: **549 tests, 547 passed, 0 failed, 2 skipped**.
- Group Files browser smoke บน Source: **10/10 checks passed** ครอบคลุม Sidebar/Popup, Preview/Download, Session deletion และ Group isolation.
- Portable build: `Build-Portable.ps1` completed with exit code 0; bundled Node.js **24.18.0**, SearXNG imports, Attachments Runtime, Tunnel runtime และ bundled Chromium checks passed.
- Packaged regression set: **65 passed, 0 failed, 0 skipped**. ChatGPT-MCP Tunnel/DPAPI, Windows process-tree shutdown, missing-state lifecycle, Browser Safe Suspension E2E และ Execution Context UI smoke passed.
- Portable ZIP lifecycle: **PASS** — extracted, started, health-checked, stopped, moved to a path containing spaces, restarted and stopped again; LocalComputer, SkillOnly references, OngoingUnderstanding SQLite, CreativeApps path persistence, WebAccess SSRF guard and LAN launcher checks passed.
- Full test suite จาก staged Portable: **549 tests, 547 passed, 0 failed, 2 skipped**.
- Group Files browser smoke จาก staged Portable: **10/10 checks passed**.
- Node syntax checks: **PASS**; Git whitespace/diff checks and exact-source CI are release gates before tag.

## ขอบเขต

- ไม่มีการเปลี่ยน Backend storage หรือ API
- ไม่มีการย้ายไฟล์จริง เพราะไฟล์ยังคงอยู่ใน Group-owned Archive ตามเดิม
- ไม่เพิ่ม Output preview หรือระบบไฟล์/Task ใหม่

## Release Assets

- `Nori-v0.45.12-Portable-Windows-x64.zip` — Windows x64 Portable package.
- `Nori-v0.45.12-document.zip` — README, license notices and documentation from the release source tree.
- `Nori-v0.45.12-SHA256.txt` — SHA-256 checksums for both archives.

## Preservation

- Previous release/tag `v0.45.11` and all earlier releases remain immutable.
- No prior release assets or tags are overwritten.
