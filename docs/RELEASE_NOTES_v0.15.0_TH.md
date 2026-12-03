# Nori v0.15.0 — Reviewed AI Answer Knowledge

วันที่ 3 ธันวาคม 2026

## การเปลี่ยนแปลง
- เพิ่มตัวเลือกแหล่งนำเข้า Session Context: **เฉพาะผู้ใช้ / เฉพาะคำตอบ AI / ทั้งสอง**
- AI Answers ที่สมบูรณ์สามารถเป็นต้นทางสำหรับสกัด Atomic Knowledge Claims ได้
- บันทึก Provenance จาก Core จริง ทั้ง Session ID, Message ID, เวลา, Model, Provider และ URL ที่ AI อ้างไว้ โดย URL ยังไม่ได้รับการตรวจยืนยัน
- คำตอบ AI จะถูกระบุว่าเป็น agent_synthesis, verification=reported, confidence=null ไม่ถูกเลื่อนเป็น verified โดยอัตโนมัติ
- จับคู่ Claim กับข้อความต้นทางและแสดงต้นฉบับ/ความรู้เดิม/คำเตือนก่อนอนุมัติ
- Preview เป็น Read-only การบันทึกเกิดเฉพาะเมื่อผู้ใช้เลือก Claims และยืนยัน Global Sharing; ไม่เปิดใช้อัตโนมัติ
- คงข้อกำหนด **EpiWeave เป็นคลังความรู้ ไม่ใช่ตัวกำหนดงานถัดไป**. OngoingUnderstanding เก็บเป้าหมาย/สถานะ/งานค้างของ SessionGroup; Agent ใช้ความรู้เพื่อช่วยงานตามเป้าหมายเดิม
- ไม่เปลี่ยนการ Reset หรือพฤติกรรม Fast Chat ของ Nori

## ข้อจำกัด
- ยังไม่ยืนยัน URL ที่ AI อ้างจริง ไม่พิสูจน์ความถูกต้องอัตโนมัติ และไม่อ่าน Tool Output เป็นหลักฐานโดยตรง
- ไม่ใช่การดึง Context หรือ OngoingUnderstanding ของ ChatGPT จากภายนอก Nori
- จำกัดการเลือกช่วงใน 500 Chat Messages ล่าสุดต่อ Session และจำนวนข้อความต่อรอบตามเดิม
- คลัง Global แชร์ข้ามทุก SessionGroup ที่เปิดใช้; ผู้ใช้ต้องตรวจความลับก่อนเลือกบันทึก

คู่มือ: docs/AI_ANSWER_KNOWLEDGE_TH.md
