# Nori v0.14.0 — Session Context → Reviewed EpiWeave Knowledge

วันที่ 3 ธันวาคม 2026

## ความสามารถใหม่
- เพิ่มปุ่ม **วิเคราะห์ข้อความจาก Session ปัจจุบัน** ใน Plugins → EpiWeave
- AI สกัด Atomic Claims จากข้อความ User ของ Nori Session ที่เลือก (ไม่จำเป็นต้องมี OngoingUnderstanding Snapshot)
- ปรับจำนวนข้อความผู้ใช้ต่อรอบ 5 / 12 / 20 / 30 และ Offset เพื่ออ่านช่วงก่อนหน้า ภายใน 500 Chat Messages ล่าสุดต่อ Session
- Preview แสดง Source Excerpt, ความรู้เดิมที่เกี่ยวข้อง และ Lexical Grounding Warning เหมือนโหมด OngoingUnderstanding
- Provenance อ้าง Group ID, Session ID, Message ID, เวลาและ fingerprint ของข้อความจาก Core จริง
- ไม่เชื่อ Verification/Confidence/Evidence ที่โมเดลส่งมา: นำเข้าเป็น reported/null ทั้งหมด
- ต้องเลือก Claim และติ๊ก Global Sharing Consent; ไม่มีการนำเข้าข้อมูลอัตโนมัติ
- Preview หมดความถูกต้องเมื่อข้อความ, Session, Plugin Permission หรือ Global Knowledge เปลี่ยน รวมถึงกรณี Reset
- บันทึกแบบ Atomic Batch พร้อม DedupeKey และให้ SessionGroup อื่นค้นต่อได้
- ไม่โหลด EpiWeave ใน Fast Chat Path ตามเดิม

## การทดสอบ
- Nori automated regression suite ทั้งระบบ
- End-to-end Chromium Headless: เลือก Session → Preview → ติ๊ก Claim → Consent → บันทึกเข้า Global DB ของชุดทดสอบ → ค้นจากอีก Group
- Ollama จริงกับ Nori Session ข้อมูลสังเคราะห์: Preview แบบ Read-only
- Portable ZIP ย้ายโฟลเดอร์จริงและทดสอบผ่าน Node.js ที่บรรจุมา, MCP/SQLite จริง และ Workflow สกัดความรู้ทั้ง OngoingUnderstanding และ Session Context

## ขอบเขตและข้อควรระวัง
- ไม่ใช่ ChatGPT Context และไม่อ่านข้อมูลจากแอป ChatGPT โดยตรง
- User Reports ไม่ใช่ความจริงที่พิสูจน์แล้ว ผู้ใช้ต้องอ่านและตรวจสอบก่อนนำเข้า
- รับเฉพาะข้อความ role=user ที่สมบูรณ์; Assistant หรือ Tool ไม่ถูกใช้เป็นแหล่งหลักฐาน
- การเลือก Batch มีไว้ควบคุมจำนวนข้อความที่ส่งเข้า Ollama และเลือกช่วงที่ต้องการ
- ข้อมูลส่วนตัวใน Context ต้องได้รับการตรวจทานโดยมนุษย์ก่อนการแบ่งปันข้าม SessionGroup
- การล้าง EpiWeave ยังคงใช้ Reset-Data.cmd ซึ่งแยกจาก AI Tools และทำงานได้แม้ Nori เปิดอยู่/หยุดอยู่

เอกสาร: docs/SESSION_CONTEXT_KNOWLEDGE_TH.md, docs/KNOWLEDGE_IMPORT_TH.md, docs/EPIWEAVE_TH.md
