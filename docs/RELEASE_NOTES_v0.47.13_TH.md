# Nori v0.47.13 — Tool Gateway Reliability

**29 ธันวาคม 2026 · Windows x64 Portable**

## สิ่งที่พบจากโปรเจกต์จริง

การทำเว็บไซต์อ้างอิง C# และเกม Riverward ด้วย Nori-MCP v0.47.12 พิสูจน์ว่า Nori เป็นช่องทางเครื่องมือจริงได้แม้ไม่ได้เรียกโมเดล Ollama ใน Core ของ External Intelligence งาน Blender, Unity, ไฟล์ และระบบทดสอบสำเร็จจริง แต่พบผลลัพธ์ที่ทำให้โมเดลเข้าใจผิดและต้องแก้ซ้ำ: VGate รายงาน structuredContent.status=error ขณะ Nori ระบุ success; ภาพ/ผลลัพธ์ใหญ่ถูกตัดกลาง JSON; argument size ถูกปฏิเสธด้วยข้อความทั่วไป; SessionGroup busy ไม่บอกว่ามีการ dispatch แล้วหรือไม่

## การเปลี่ยนแปลง

- **Downstream operation truth:** CreativeApps แยกผลการส่งคำสั่งกับผลที่โปรแกรมตอบกลับ กรณี explicit downstream status=error จะเป็น failure, reason DOWNSTREAM_REPORTED_ERROR และเก็บ effect uncertain หากอาจมีผลบางส่วน ไม่แปลงเป็น verified_failed หรือ replay โดยอัตโนมัติ
- **Bounded tool delivery:** LocalComputer/CreativeApps ส่งผลลัพธ์ขนาดไม่เกิน 48,000 UTF-8 bytes แบบเดิม ผลใหญ่ส่ง JSON envelope ที่อ่านได้ มี SHA-256, byte count, character count, actionId และสถานะ cache ชัดเจน ไม่ตัด JSON ดิบกลางคัน
- **อ่านผลเดิมเป็นหน้า:** nori_read_tool_result ใน Native model และ ChatGPT-MCP อ่านผลเดิมโดยไม่ต้องสั่งงานซ้ำ (Native schema เปิดเมื่อมีผลใหญ่หรือขอ nori_load_tools ไม่เพิ่มภาระ prompt เริ่มต้น) ใช้ exact Session/Group/plugin/actionId และ offset/nextOffset; limit 1–6000 UTF-16 units. TTL 15 นาที, ต่อ record 8 MiB, รวมต่อ broker 24 MiB/16 records; RAM เท่านั้น ไม่เก็บเนื้อหาดิบใน audit หรือบนดิสก์ อ่านข้าม Session หรือหลังเปลี่ยน permission ไม่ได้ ผลที่หมดอายุหรือใหญ่เกินงบต้องขอผลลัพธ์แคบลงหรือใช้ file-backed screenshot ตาม schema
- **Tool arguments:** ปัจจุบันคงขีดจำกัด 30,000 UTF-16 units ของ JSON args; มี TOOL_ARGUMENT_LIMIT, ขนาดจริง, limit, utf8Bytes และ dispatched=false ที่ Core preflight; ไม่ลดขนาดเงียบๆ หรือใช้งานคำสั่งบางส่วน
- **Busy observability:** ChatGPT-MCP ส่ง GROUP_BUSY พร้อม dispatched=false, retryable=true, ticketRetained=true เมื่อ Group มี operation/handoff อยู่ก่อน dispatch. Ticket ที่ยังไม่ถูกใช้ใช้ต่อได้ก่อนหมดอายุ; หากผลจริงไม่แน่นอนไม่ให้ replay. รอบนี้ยังรักษา Group lock เดิม ไม่อ้างว่าได้เพิ่ม resource-parallel dispatch แล้ว
- ไม่มีการเพิ่ม model calls เพื่อทำ telemetry หรือจำกัดจำนวนรอบ/เวลาโปรเจกต์

## หลักฐานและขอบเขต

Regression test จากรูปแบบข้อผิดพลาดจริง RED ของ v0.47.12 ก่อนแก้: nested error false positive, missing paged delivery, unknown argument budget. GREEN ใน source: nested error, valid bounded result, exact cached reconstruction, scope isolation, permission fence, structured MCP limit/busy และการอ่านผลผ่าน HTTP โดยไม่ dispatch ซ้ำ. Tests: tests/tool-gateway-reliability.test.js และ tests/shared-tool-outcome-http.test.js. Required release checks: full source suite, real browser smoke, exact portable relocation/Stop-Nori, remote CI and immutable release assets; publish only after all gates pass. ผลทดสอบ Core ไม่ใช่การรับประกันความแม่นยำของโมเดลขนาดเล็กหรือความเร็วของโปรเจกต์ทั้งหมด

ยังต้องพัฒนาต่อในรุ่นถัดไป: resource-scoped concurrency/admission, generic shell partial-effect receipts, การแก้ Blender CLI executable discovery, app readiness สำหรับ Unity editor compile, atomic large-file transfer ที่เป็น native tool โดยตรง และ native agent benchmark งานยาวหลายประเภท. ไม่มีการแก้ไข runtime/game ที่ผู้ใช้กำลังใช้อยู่ด้วย release นี้ และ v0.47.12 tag/asset เก่าไม่ถูกแก้ไข
