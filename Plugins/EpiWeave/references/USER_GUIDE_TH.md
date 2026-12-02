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
