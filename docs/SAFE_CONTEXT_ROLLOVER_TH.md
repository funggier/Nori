# Nori v0.21.0 — Safe Context Rollover (คู่มือภาษาไทย)

## วัตถุประสงค์
เมื่อบทสนทนายาวหรือเข้าใกล้ Context Window ที่กำหนดไว้ Nori สามารถใช้ Ollama **ช่วยร่างสรุปสำหรับ Session ใหม่** โดยอ้างอิงข้อความผู้ใช้/AI ใน Session เดิม มีสถานะสิ่งที่ไม่แน่ใจ และรักษา Durable Task เดิมได้โดยไม่สั่ง Tools ซ้ำ

## วิธีใช้
1. เปิด Session เดิมใน Nori และคลิก **Context** เพื่อดูตัวเลขประมาณการ เทียบกับ Context Window ที่ร้องขอให้ Ollama ใช้ (ถ้ามี).
2. หากใกล้ 80% Nori จะแสดง Context · Rollover? เป็นคำแนะนำ **ไม่ใช่คำสั่งบังคับย้าย Session** และไม่ใช่จำนวน Tokenizer ที่แม่นยำ.
3. คลิก **Handoff Session** (หรือ Prepare Safe Rollover ในหน้าต่าง Context), เลือก Durable Task จาก Tasks ก่อนถ้าต้องการเชื่อม Task เข้า Session ใหม่.
4. คลิก **Generate Rollover Draft (Ollama)** ให้โมเดลที่เลือกทำสรุปโดยไม่เรียก Tool.
5. ตรวจ Summary ที่ได้, รายการ Source Message IDs และรายการสิ่งที่ยังไม่แน่ใจ; ปรับแก้สรุปได้.
6. คลิก **ยืนยันและสร้าง Session** เพื่อสร้าง Session ใหม่ที่ว่าง โดยเก็บสรุปและการอ้างอิงแหล่งข้อมูลไว้ใน metadata.

หากไม่ต้องการใช้ AI ก็ยังกรอกสรุปเองและใช้ Handoff แบบเดิมได้ทันที

## กลไกความปลอดภัย
- **Preview ไม่ใช่ Commit:** โมเดลไม่มีสิทธิ์เรียก Tool ผ่านขั้นตอนนี้, Preview ไม่สร้าง Session/แก้ Task/เปลี่ยน Plugin Permission/นำข้อมูลเข้า EpiWeave
- **อ้างอิงข้อความต้นทาง:** เลือกได้เฉพาะ Message IDs ที่มีอยู่จริงใน Source Session (สูงสุด 24 ข้อความล่าสุดที่สมบูรณ์, อ้างได้ 1–12 รายการ และต้องมีข้อความผู้ใช้จริงอย่างน้อยหนึ่งรายการ) ข้อความ Assistant ยังเป็นหลักฐานที่ไม่ยืนยันความจริง
- **ห้ามเรียกซ้ำ:** เมื่อยืนยัน Core สร้าง Session ว่าง ไม่คัดลอก Chat History, Tool Results, pending Tool Approvals, Action receipts หรือรัน Tool เดิม
- **Task Safety:** รองรับเฉพาะ Task ที่ planned หรือ paused และไม่มี Action uncertain/dispatching; ต้องตรวจ revision ของ Task อีกครั้งก่อน Commit. Tool ที่ค้างหรือมีผลลัพธ์ไม่แน่นอนต้องตรวจสอบ/แก้ไขก่อน
- **Source Safety:** มีรหัส Preview แบบใช้ครั้งเดียวหมดอายุใน 10 นาที; ตรวจ Source Session revision, ข้อความล่าสุด/ข้อความที่อ้าง, จำนวนข้อความ, Group Goal และ Task revision ก่อนยืนยัน ถ้าต้นทางเปลี่ยนต้องสร้าง Draft ใหม่
- **Privacy Gate:** ปฏิเสธ Summary ที่โมเดลสร้างแล้วพบรูปแบบ Email/Token/Identifier ที่เสี่ยง (best effort, ไม่ใช่ DLP ครบถ้วน) ผู้ใช้สามารถเขียนสรุปเองได้
- **ความต่อเนื่อง:** Global/Group Profile Memory และ OngoingUnderstanding ยังคงแยกจาก Session ตามเดิม Nori ไม่ทำการเลื่อน/ลบ Memory อัตโนมัติใน Rollover

## API (เฉพาะ 127.0.0.1)
- `GET /api/groups/{gid}/sessions/{sid}/context` ส่งคืน `context` (ค่าเดิม) และ `rollover` (คำแนะนำ, threshold 0.8, source ของข้อมูลที่ใช้เปรียบเทียบ)
- `POST /api/groups/{gid}/sessions/{sid}/rollover/preview` รับ `{model:"qwen3.5:4b",taskId:null}` ให้ Draft พร้อม Source IDs และ Token ใช้ครั้งเดียว
- `POST /api/groups/{gid}/sessions/{sid}/rollover/commit` รับ `{token,confirmed:true,title,summary}` ต้องมีการยืนยันจากผู้ใช้ หลัง Commit จะได้ Session ใหม่และ Task ID ที่อ้าง
- API `POST /handoff` เดิมยังรองรับสรุปที่ผู้ใช้เขียนเองโดยไม่ต้องใช้ AI

## ข้อจำกัดที่ต้องทราบ
**v0.21 ยังไม่ได้สลับ Session ให้อัตโนมัติทันทีที่ Context ใกล้เต็ม** เพราะผลของ AI อาจคลาดเคลื่อนและ Task อาจมี Action ที่ต้องมนุษย์ตรวจสอบ ขณะนี้ระบบให้คำแนะนำอัตโนมัติและสร้าง Draft ด้วยปุ่มเดียว แต่ยังต้องยืนยันก่อนสร้าง Session ใหม่ เพื่อรักษาสิทธิ์และความปลอดภัยของงาน

Summary เป็นข้อมูลจากโมเดลที่อาจผิดพลาด และ Source Message ID พิสูจน์เพียงว่ามีข้อความนั้นอยู่จริง ไม่ได้พิสูจน์ข้อเท็จจริงของเนื้อหา. ขั้นตอนนี้ยังไม่ใช่ Automatic Context Compaction ภายใน Session เดียวและไม่ทำให้โมเดลรับประวัติทั้งหมดเข้า Prompt โดยอัตโนมัติ

## ทดสอบ
ใช้ `node --test tests/*.test.js`, `node tests/live-safe-rollover-ui-smoke.js`,
`node tests/live-context-handoff-ui-smoke.js`, `node tests/live-safe-rollover-ollama-smoke.js qwen3.5:4b` และ `powershell -ExecutionPolicy Bypass -File scripts/Test-Portable-Relocation.ps1`. ทดสอบในโฟลเดอร์ Data จำลองเท่านั้น ไม่ใช่ข้อมูลจริงของผู้ใช้
