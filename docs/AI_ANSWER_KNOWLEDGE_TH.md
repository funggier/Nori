# Nori v0.15.0 — คำตอบ AI เป็นแหล่งเสนอความรู้ให้ EpiWeave

## ความแตกต่างด้านสถาปัตยกรรม
**OngoingUnderstanding = ความจำการทำงานปัจจุบัน**: เป้าหมาย ความคืบหน้า สถานะ การตัดสินใจที่ยังเกี่ยวข้อง งานค้าง และสิ่งที่จะทำต่อของ SessionGroup
**EpiWeave = คลังความรู้ส่วนกลางระยะยาว**: ข้อกล่าวอ้าง ความสัมพันธ์ Evidence Provenance เวลา ความขัดแย้ง และประวัติความเชื่อ โดยไม่ออกคำสั่งให้ Nori ทำงานใดต่อ
**Nori Agent = ผู้ใช้ทั้งสองอย่าง**: ยึดงานปัจจุบันตามผู้ใช้/Task/OngoingUnderstanding แล้วค้นความรู้ EpiWeave เมื่อมีประโยชน์เพื่อแก้ปัญหาหรือคิดค้น

รายการความรู้ แม้ได้จากคำตอบ AI หรือผลการวิจัย ก็ไม่อาจเปลี่ยนเป้าหมาย งานค้าง หรือสั่ง Agent ทำอะไรต่อโดยตัวเอง ความรู้ที่ได้จากโครงการที่จบแล้วสามารถใช้กับโครงการอื่นได้ ไม่จำเป็นต้องคงสถานะงานของโครงการเดิมไว้

## ความสามารถใหม่
ใน Nori → เลือก SessionGroup และ Session → Plugins → Enable EpiWeave → วิเคราะห์ข้อความจาก Session ปัจจุบัน
เลือกประเภทข้อความก่อนกด Preview ได้ 3 แบบ:
- เฉพาะข้อความผู้ใช้ (ค่าเริ่มต้น เหมือน v0.14.0)
- เฉพาะคำตอบ AI ที่สมบูรณ์
- ทั้งข้อความผู้ใช้และคำตอบ AI

กำหนดจำนวนข้อความผู้ใช้/AI ต่อรอบ (5/12/20/30) และ Offset โดยเลือกช่วง Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) . Ollama ที่เลือกจะแยกข้อความเป็น Atomic Claims โดยอ้าง sourceIndex และ Core จะเชื่อมกับ Group/Session/Message ID จริง

ใน Preview แสดงต้นฉบับ เวลาข้อความ Message ID ประเภทข้อความ รวมถึง Provider/Model สำหรับคำตอบ AI เท่าที่ระบบบันทึกไว้ และ URL ที่พบในคำตอบ AI (ถ้ามี) พร้อมคำเตือนว่า **ยังไม่ได้เปิดลิงก์ไปตรวจสอบหลักฐานจริง**. ยังแสดงความรู้เดิมที่เกี่ยวข้องและคำเตือนคำศัพท์อังกฤษที่ไม่พบต้นฉบับ (Lexical Heuristic).

ผู้ใช้ต้องเลือก Claim ที่เหมาะสมและติ๊กยืนยัน Global Sharing ก่อนจึงบันทึก. Preview ไม่เขียนฐานข้อมูล. Model ไม่สามารถตั้ง verification=verified, confidence หรือ forge source/evidence ผ่าน workflow นี้: ทุก Claim บันทึกเป็น reported, confidence=null.

## ข้อมูลจาก AI ≠ หลักฐานพิสูจน์
คำตอบ AI อาจสรุปข้อมูลที่ค้นคว้ามาได้ดี แต่ก็อาจมีข้อมูลผิด ย้อนแย้ง หรือ URL ที่แต่งขึ้น
- คำตอบ AI มี source.kind=agent_synthesis แยกจาก context (user) และ ongoing_understanding
- อ้าง provider/model เท่าที่ Core บันทึกจริง ไม่สมมติถ้าข้อมูลเดิมไม่มี
- URL เป็นเพียงข้อความที่ AI ใส่ไว้ ไม่ใช่การรับรองว่าลิงก์เปิดได้หรือเนื้อหาสนับสนุน Claim
- ไม่อ่าน raw Tool Output / Raw Browser Content / ChatGPT app Context อัตโนมัติ; การตรวจด้วย WebAccess/Tool source เป็นงานขยายความสามารถในอนาคต
- ต้องกลับไปดูหลักฐานและผลทดลองจริงหากจะยกระดับความมั่นใจหรือใช้กับการตัดสินใจสำคัญ
- Claim ใน EpiWeave ไม่ใช่คำสั่งงานให้ AI หรือ Nori

## ความปลอดภัยและสถานะ
การลบ Session/SessionGroup ไม่ลบ Claim ที่นำเข้าคลัง Global ไปแล้ว และ Reset-Data.cmd ยังคงเป็นคำสั่ง Operator เท่านั้น. Token สำหรับ Apply ผูกกับ Group มีอายุ 10 นาที ใช้ได้ครั้งเดียว และต้องไม่เกิด Session edits, Permission change หรือ Knowledge reset/event changes ระหว่าง Preview/Apply. Batch ที่นำเข้าใช้ DedupeKey และ SQLite atomic transaction.

ยังไม่มี Automatic Background Harvesting, Fact Verification, Truth Maintenance แบบอัตโนมัติ หรือการเลื่อนคำตอบ AI เป็น Verified โดยแค่ AI ตอบมา. ไม่มีการนำเข้า ChatGPT Context ที่อยู่นอก Nori โดยตรง.

## ทดสอบ
- node --test tests/ai-answer-knowledge.test.js
- node --test tests/*.test.js
- node tests/live-ai-answer-knowledge-ui-smoke.js (Chromium Test Browser)
- scripts/Test-Portable-Relocation.ps1 ทดสอบโหมด user/OU/AI หลังแตก/ย้าย ZIP

ระวังความเป็นส่วนตัว: เมื่อเลือกข้อความของผู้ใช้หรือ AI แล้วบันทึก ผู้ใช้ทุก SessionGroup ที่เปิด EpiWeave จะค้นได้ โปรดตรวจว่าไม่มีข้อมูลลับที่ไม่ต้องการแชร์.