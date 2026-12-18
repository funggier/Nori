# Nori v0.18.0 — Automatic Profile Memory (ไม่ต้องตรวจทานก่อนบันทึก)

## ทำงานอย่างไร
Nori เรียนรู้ Memory อัตโนมัติจากข้อความผู้ใช้ใน Nori หลัง Chat Turn ตอบสำเร็จ โดยไม่ต้องแสดง Preview หรือรอให้ผู้ใช้กด Review/Approve ข้อมูลเข้า Queue แล้ว Worker ประมวลผลแยกจากการส่งคำตอบ

ค่าเริ่มต้นเป็น ON และสามารถสั่ง Pause ได้ใน Global Memory หรือ Group Memory รวมทั้งเลือก Ollama Model สำหรับสกัด Memory โดยเฉพาะ หากไม่เลือกจะใช้ Model ที่เลือกใน Chat เดิม

## การแยกขอบเขต
- Global Memory: ความชอบและบริบททั่วไปที่ผู้ใช้ระบุหรือสังเกตได้จากข้อความและมีเหตุผลว่าใช้ข้ามโปรเจกต์ได้ ข้ออนุมานแบบ inferred ไม่ขึ้น Global อัตโนมัติ
- SessionGroup Memory: มุมมองเฉพาะกลุ่มและข้ออนุมานที่ยังไม่แน่ใจ ข้อมูลเฉพาะ Group ไม่ถูกคัดลอกทั้งหมดขึ้น Global
- รายการที่เรียนรู้อัตโนมัติเป็น active ได้ทันที แต่ไม่ได้แปลว่า verified fact หรือผ่าน Human Review (reviewedAt เป็น null)
- ยังคงชนิด explicit / observed / inferred และ confidence ของ inferred ไม่เกิน 0.8 ตลอดจน Source ID/เวลา/ข้อความต้นฉบับ
- หากหัวข้ออัตโนมัติเดิมเปลี่ยน ระบบทำรายการเดิมเป็น disputed และสร้างตัวใหม่ โดยไม่เขียนทับ Manual Memory เดิม

## หลักฐานและความปลอดภัย
ทุก Auto Memory บันทึก Group ID, Session ID, Message ID, เวลาของข้อความ, sourceQuote ที่ตรงกับข้อความ User จริง และ sourceRef ที่สร้างโดย Core. ไม่ยอมรับ Source ID ที่โมเดลกล่าวอ้างเอง และไม่บันทึกคำตอบ Assistant, Tool, System หรือ Turn ที่ล้มเหลวเป็น Profile Memory

ข้อความที่ตรวจพบข้อมูลลับ/ข้อมูลอ่อนไหวจะไม่ถูกส่งสกัด ระบบนี้ไม่ใช่ DLP แบบสมบูรณ์และการมี sourceQuote ตรงไม่ใช่การพิสูจน์ว่าคำแปลความของ AI ถูกต้อง ห้ามใช้ Memory แก้ Task/Goal/Permissions/Config หรือเขียน EpiWeave อัตโนมัติ

รายการที่ AI เข้าใจผิดสามารถเข้า Memory Records & Corrections เพื่อ Mark incorrect/disputed หรือ Reject ได้ โดยไม่ต้องอนุมัติรายการปกติในทุก Turn

## ความเร็ว ความทนทาน และ API
- Queue เก็บที่ Data/SessionGroups/{GroupID}/profile-auto-queue.json เป็น Message/Session IDs และสถานะโดยไม่ทำสำเนาข้อความต้นฉบับซ้ำ
- Resume งาน running เป็น queued เมื่อ Core เปิดใหม่; งานล้มเหลวจะถูกลองใหม่แบบจำกัดเมื่อมีงานใหม่หรือเปิด Core ใหม่ รวมสูงสุด 3 ครั้ง
- เมื่อเริ่ม Chat ใหม่ จะยกเลิกโมเดลของ Worker เพื่อให้ Chat ทำงานก่อน
- ตั้งค่า Timeout ด้วย NORI_AUTOMEMORY_TIMEOUT_MS ตั้งแต่ v0.43.3 ค่าเริ่มต้น 0 = ไม่จำกัดงบเวลาสกัด Memory, ค่าบวกจำกัด 10000–180000 ms; Chat ใหม่หรือการปิด Memory ยังคงยกเลิก Worker ตามเดิม
- GET /api/memory/auto ดู enabled/model/revision
- PUT /api/memory/auto กำหนด expectedRevision, enabled และ model (optional)
- GET /api/groups/{gid}/memory/auto ดู queued/running/done/skipped/failed
- คง SHA256 Revision History, Retention 0–50, OngoingUnderstanding และ EpiWeave ตามเดิม
- ไม่สแกนข้อความเก่าย้อนหลังเองและไม่กู้ SessionGroup ที่ผู้ใช้ตั้งใจลบ

## ข้อจำกัด
ยังไม่มีการรับบริบท ChatGPT จากภายนอก Nori โดยตรง ไม่มีการตรวจความจริงภายนอกหรือ semantic contradiction detection และโมเดลขนาดเล็กอาจไม่สามารถคืน JSON ที่มี sourceQuote ตามข้อกำหนด จึงอาจไม่มี Memory ใหม่สำหรับบาง Turn

## ทดสอบ
- node --test tests/*.test.js
- node tests/live-auto-memory-ui-smoke.js
- node tests/live-auto-memory-ollama-smoke.js
- scripts/Test-Portable-Relocation.ps1
## เพิ่มเติม v0.19.0 — ความทนทานของ Automatic Memory

- **รักษาข้อมูลต้นทางระยะยาว:** Core ค้นข้อความจาก Message ID จริงได้แม้ข้อความนั้นเก่ากว่า 500 ข้อความล่าสุดใน Session
- **Queue และ Deferred:** ขณะมีงานค้างถึง 120 รายการต่อกลุ่ม งานที่เกินจะบันทึก Message/Session ID ในคิว Deferred แทนการทิ้ง โดยเก็บเพิ่มได้ 1,000 รายการ; หากเต็มทั้งสองชั้น ระบบไม่เขียนข้อความลง Memory และเพิ่มตัวนับ Overflow เพื่อแจ้งข้อจำกัดชัดเจน
- **Chat First:** เมื่อแชทเริ่ม Core หยุดงาน Extractor หากต้องแย่ง Ollama; เมื่อแชทจบจะปลุก Worker อีกครั้ง แม้ Worker ก่อนหน้ายังอยู่ระหว่างยกเลิก
- **Human Rejection Veto:** หากผู้ใช้กด Reject รายการอัตโนมัติของหัวข้อใด Nori จะไม่สร้างข้อมูลอัตโนมัติในหัวข้อเดียวกันขึ้นมาแทนอย่างเงียบ ๆ จนกว่าผู้ใช้จะเปลี่ยนสถานะรายการที่ Reject เอง; การแก้ผิดนี้เป็นทางเลือก ไม่ใช่ขั้นตอนตรวจทานบังคับ
- **ลดความเสี่ยงแชร์ข้าม Group:** เมื่อ Source Quote บอกว่าจำกัดเฉพาะโปรเจกต์หรือกลุ่ม ระบบจะเก็บใน Group แม้โมเดลเสนอให้บันทึก Global
- **Privacy Gate:** เพิ่มตัวคัดกรองเบื้องต้นสำหรับอีเมลและรูปแบบ Credentials/Identifiers ชัดเจน นอกเหนือจากตัวคัดกรองรุ่นก่อน (ยังไม่ใช่ระบบ DLP สมบูรณ์)
- **Queue UI:** ใน Group Memory มีจำนวน Queued, Deferred, Running, Done, Failed, Skipped และ Overflow รวมถึง Error ล่าสุด และปุ่ม Retry failed jobs เฉพาะเมื่อจำเป็น
- **API เพิ่มเติม:** POST /api/groups/{gid}/memory/auto/retry จะนำงานที่ Failed กลับเข้าคิวใหม่โดยไม่ขออนุมัติ Memory ทีละรายการ แต่ต้องสั่งด้วยผู้ใช้เมื่อครบความพยายามหรือพบความผิดปกติ
- ข้อมูลเก่าของ Global/Group Memory, EpiWeave, OngoingUnderstanding, และ User Sessions ไม่ถูกโยกย้ายหรือแปลงโดยการอ่าน
