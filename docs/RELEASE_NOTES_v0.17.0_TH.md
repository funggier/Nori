# Nori v0.17.0 — Release Notes (ภาษาไทย)

## Memory Evidence & Human Review
- เพิ่ม Evidence แยกรายรายการให้ Global และ Group Memory พร้อม explicit/observed/inferred, sourceRef, observedAt, confidence และ Review status
- รายการใหม่เป็น pending และจะไม่เข้าสู่ Agent Context จนผู้ใช้กด Review: use as context
- ผู้ใช้สามารถ mark disputed/rejected เพื่อหยุดใช้ข้อมูลที่มีปัญหา
- คัดลอก Group → Global ต้องยืนยันการแชร์, ตรวจ Revision สองขอบเขต และ Global ต้อง Review อีกครั้ง
- คง compatibility กับ v0.16 Global/Group Memory, Revision Retention, checksum, OngoingUnderstanding และ EpiWeave

## การทดสอบ
- เพิ่ม API/Storage tests ครอบคลุม provenance, conflict, global sharing consent, checksum และความคงอยู่ของ Global
- เพิ่ม Chromium UI smoke สำหรับการเพิ่ม/Review/Promote/Review อีกครั้ง
- Regression tests 91/91 PASS และ Chromium Evidence Review UI smoke PASS (Group/Global Review + Mobile). ผลตรวจ Portable ZIP/Asset บันทึกแยกหลังสร้างและตรวจจริง

## ข้อจำกัด
ยังไม่มี automatic Memory synthesis, semantic conflict analysis หรือ external source verification.
SourceRef ระบุโดยผู้ใช้/ผู้ดูแลเองและไม่ถือว่าได้รับการยืนยันภายนอก