# Nori v0.45.3 — ChatGPT-MCP Tunnel Settings and Lifecycle (2026-12-21)

## สรุป

ปรับการจัดการ ChatGPT-MCP Secure Tunnel ให้เป็นส่วนหนึ่งของ Nori Core และหน้า Settings โดยตรง ลดการพึ่งพา CMD wrappers ภายนอก และทำให้พอร์ต MCP ปรับเปลี่ยนได้จาก Web UI

## สิ่งที่เปลี่ยนแปลง

- เพิ่มช่อง MCP Server Port ใน Settings (1024–65535, ค่าเริ่มต้น 8899) และบันทึกค่าลง Tunnel configuration
- เมื่อบันทึก Settings จะ bind MCP loopback listener ไปยังพอร์ตใหม่ทันที โดยเปิด listener ใหม่ให้พร้อมก่อนปิด listener เดิม หาก bind ไม่สำเร็จจะคง listener เดิมไว้
- เมื่อมี Tunnel configuration ที่พร้อมใช้งาน Nori จะเริ่ม Tunnel อัตโนมัติหลัง MCP listener พร้อม และหยุดเฉพาะ Tunnel process ที่ Nori เป็นเจ้าของเมื่อปิด Core
- Settings UI รองรับการเชื่อมต่อและตัดการเชื่อมต่อ Tunnel โดยไม่ต้องเปิด CMD wrapper แยก
- นำ Setup/Start/Status/Stop CMD wrappers ของ ChatGPT-MCP Tunnel ออกจาก root และ Portable package; PowerShell implementation ยังคงอยู่ภายใน scripts/
- ปรับเอกสารภาษาไทยและ contract/HTTP tests ให้ตรงกับ lifecycle และพอร์ตที่ตั้งค่าได้

## การตรวจสอบ

- npm test: 500 tests, 498 passed, 0 failed, 2 skipped
- Focused ChatGPT-MCP tests: 22/22 passed
- node --check สำหรับไฟล์ JavaScript ที่แก้ไข: ผ่าน
- PowerShell parser checks สำหรับ scripts/build manifests ที่แก้ไข: ผ่าน
- git diff --check: ผ่าน

## ขอบเขตที่ยังไม่ยืนยัน

การทดสอบชุดนี้ใช้ mocked Tunnel manager ใน HTTP tests และยังไม่ใช่การทดสอบเชื่อมต่อกับ OpenAI control plane ด้วย Tunnel credentials จริง จึงไม่กล่าวอ้างว่าการเชื่อมต่อภายนอกผ่านการทดสอบแล้ว

## Upgrade

อัปเดต Portable package เป็น v0.45.3 และตั้งค่า Tunnel ID, Organization ID, Runtime API Key และ MCP Server Port ผ่าน Settings → ChatGPT-MCP Tunnel ตามคู่มือ docs/CHATGPT_MCP_TUNNEL_TH.md