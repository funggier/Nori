# EpiWeave ใน Nori

EpiWeave เป็น Plugin คลังความรู้กลางร่วมกันทุก SessionGroup เก็บใน Nori/Data/Global/EpiWeave/epiweave.sqlite ประวัติ Evidence และ Claims ไม่หายเมื่อ Session/SessionGroup ถูกลบ แต่หากลบทั้ง Data ของ Nori โดยไม่สำรองจะทำให้ข้อมูลสูญหายได้

## ใช้งาน
เปิด Nori → เลือก SessionGroup → Plugins → Enable EpiWeave → ตั้ง Ask/Allow All
ค้นผ่าน epiweave_search, epiweave_neighbors, epiweave_history; บันทึกผ่าน epiweave_record และ epiweave_ingest ที่รับ Claims สกัดจากงาน/Context/Connector ที่ได้รับอนุญาต

ทุกกลุ่มที่เปิด Plugin สามารถอ่านความรู้เดียวกัน อย่าเก็บความลับที่ไม่ควรเข้าถึงข้ามกลุ่ม Verification และ Confidence ไม่เท่ากับการพิสูจน์จริง ผู้ใช้และ AI ต้องตรวจหลักฐาน

## Reset
เรียก Plugins/EpiWeave/Status-EpiWeave.cmd เพื่อดูข้อมูล และ Plugins/EpiWeave/Reset-Data.cmd เพื่อรีเซ็ตคลังความรู้กลางทั้งหมด
ใช้ได้แม้ Nori กำลังทำงานหรือหยุดอยู่ ระบบรับเฉพาะ Y/y เพื่อยืนยัน ไม่กระทบ Session, SessionGroup, OngoingUnderstanding, Config และ Credentials ของ Nori

รายละเอียดเพิ่มเติมที่ docs/EPIWEAVE_TH.md

## Reviewed Knowledge Import (Nori v0.14.0)
เลือก SessionGroup และ Session ใน Nori → Plugins → เปิด EpiWeave → กด **วิเคราะห์ข้อความจาก Session ปัจจุบัน**. เลือกจำนวนข้อความผู้ใช้ 5/12/20/30 ต่อรอบและ Offset 0–500 เพื่ออ่านข้อความเก่าในกรอบ 500 Chat Messages ล่าสุด. ระบบให้ Ollama เสนอ Claims จาก User Messages ที่สมบูรณ์เท่านั้น **ไม่เอาคำตอบ AI หรือ Tool Outputs เป็นหลักฐานต้นทาง**. ตรวจ Source/เวลา/คำเตือนและเลือก Claim ที่ต้องการ พร้อมยืนยันการแชร์ Global ก่อนบันทึกจริง. ข้อมูลเป็น reported ไม่ใช่ verified. อ่าน docs/SESSION_CONTEXT_KNOWLEDGE_TH.md และ docs/KNOWLEDGE_IMPORT_TH.md

## v0.15.0 — ใช้คำตอบ AI สร้างข้อเสนอความรู้
ในหน้า EpiWeave เลือกอ่านข้อความ **ผู้ใช้ / AI / ทั้งสอง** ก่อนสกัด. คำตอบ AI ที่เสร็จสมบูรณ์ใช้เป็นข้อมูลตั้งต้นได้ แต่ถือเป็น reported, unverified เท่านั้น พร้อม Provider/Model/เวลา/Message ID/URL ที่ AI อ้าง. ต้องตรวจและยืนยัน Global Sharing ก่อนบันทึก. **คลัง EpiWeave ไม่ได้กำหนดงานที่ Nori ต้องทำต่อ; OngoingUnderstanding เป็นความจำสถานะงานปัจจุบัน**. ดู docs/AI_ANSWER_KNOWLEDGE_TH.md
