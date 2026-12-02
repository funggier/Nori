# Nori v0.12.0 — EpiWeave Global Knowledge Integration

วันที่ 3 ธันวาคม 2026

## สิ่งที่เพิ่ม
- EpiWeave Temporal Knowledge Graph เป็น Plugin อิสระ (Skill + Tools) โดยใช้ MCP Server จริงจากโครงการ funggier/EpiWeave
- ใช้ Global Knowledge Store ชุดเดียวสำหรับทุก Nori SessionGroup ที่ Data/Global/EpiWeave/epiweave.sqlite ข้อมูลยังคงอยู่แม้ลบ Session/SessionGroup ต้นทาง
- MCP Tools 8 รายการ: record, ingest, search, neighbors, claim, history, timeline, stats
- Nori Agent สามารถค้น Plugin → อ่าน Skill → ค้น Tools → เรียกใช้ผ่านระบบ Ask/Allow ต่อ SessionGroup ตามเดิม พร้อม Single-use approval และการตรวจ Revision ก่อนสั่งงาน
- นำเข้า Claim จาก Chat จะ Stamp GroupId/SessionId จริง ไม่เชื่อค่า groupId/sessionId ที่โมเดลใส่เข้ามา
- เพิ่มการเปิด/ปิดและเลือก Permission ของ EpiWeave ในหน้า Plugins
- Reset-Data.cmd และ Status-EpiWeave.cmd ของ EpiWeave รันได้อิสระแม้ Nori เปิดอยู่หรือไม่ทำงาน Reset จะถาม Y/y แล้วล้างเฉพาะ Global Knowledge
- โค้ดหลักและระบบตอบสนทนาปกติไม่ต้องเปิด EpiWeave MCP Process ก่อนผู้ใช้เลือกใช้งาน

## การทดสอบ
- Nori automated regression suite: 58/58 ผ่านก่อนเพิ่มการทดสอบชุดขยาย
- EpiWeave real MCP stdio: Group A บันทึกแล้ว Group B ค้นพบ, ลบ Session/Group A ยังคืนผลได้, Ask/Allow, stale permission ticket, HTTP API, offline Reset-Data.cmd และ Reset ระหว่าง Nori Test App ทำงาน
- EpiWeave upstream standalone v0.1.0 มีชุดทดสอบของตัวเองและ Release แยก
- การใช้งานจริงกับ Ollama และ UI หลังติดตั้ง v0.12.0 บนเครื่องหลักยังต้องตรวจรับ

## ขอบเขตและคำเตือน
- **Global หมายถึง global ภายในหนึ่ง Nori installation** ไม่ใช่บริการ cloud ระหว่างคอมพิวเตอร์หลายเครื่อง
- ทุก SessionGroup ที่เปิด EpiWeave สามารถอ่านความรู้ที่บันทึกจากกลุ่มอื่นได้ อย่าส่งข้อมูลลับเข้าคลังโดยไม่ตั้งใจ
- Confidence, Verification Label และ Evidence Reference ยังไม่ได้รับการตรวจความถูกต้องโดยอัตโนมัติ
- AI ยังไม่สกัดความรู้จาก OngoingUnderstanding หรือ Context อัตโนมัติ ต้องสั่ง Agent ใช้ Tool ที่มีสิทธิ์ก่อน
- อย่าลบหรือทับ Data/Global/EpiWeave ขณะอัปเกรดหรือย้าย Nori หากต้องการเก็บคลังเดิม
- แยก Reset จาก Agent Tools ผู้ใช้เรียกผ่าน .cmd เท่านั้น

ดู docs/EPIWEAVE_TH.md และ Plugins/EpiWeave/references/USER_GUIDE_TH.md
