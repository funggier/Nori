# Nori v0.45.5 — Portable Tunnel wrapper exclusion hardening (2026-12-22)

## สรุป

Patch release สำหรับเพิ่มการตรวจสอบขั้นสุดท้ายของ Portable packaging เพื่อไม่ให้ CMD wrappers รุ่นเก่าของ ChatGPT-MCP Tunnel ติดไปกับ package จาก base runtime

## สิ่งที่เปลี่ยนแปลง

- ลบและตรวจยืนยัน root-level Setup/Start/Status/Stop ChatGPT-MCP Tunnel CMD wrappers อีกครั้งทันที ก่อนเริ่ม staged acceptance tests
- ตรวจ ZIP archive โดยตรงและปฏิเสธ package หากพบ legacy Tunnel wrappers ที่ root
- คงการตั้งค่า ChatGPT-MCP Tunnel ผ่าน Nori Settings, automatic lifecycle และ MCP Server Port แบบปรับเปลี่ยนได้ทันทีจาก v0.45.4

## Verification

- Source CI ต้องผ่านบน commit ของ v0.45.5
- Portable build ต้องผ่าน staged Safe Suspension/Browser/Tunnel acceptance tests และ archive inspection
- ยังไม่ถือว่าการเชื่อมต่อ OpenAI control plane ด้วย credentials จริงได้รับการทดสอบจาก automated tests