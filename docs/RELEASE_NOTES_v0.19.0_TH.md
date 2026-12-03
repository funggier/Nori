# Nori v0.19.0 — Automatic Memory Reliability (ภาษาไทย)

Nori เรียนรู้ Profile Memory เองจาก User Chat ที่จบสมบูรณ์เหมือน v0.18.0 **ไม่กลับมาบังคับให้ผู้ใช้ Review/Approve ทีละรายการ**

## ปรับปรุง
- คืนข้อมูล Memory ได้จาก Message ID จริงแม้เก่ากว่า 500 ข้อความล่าสุด
- Queue แบบทนทาน: 120 รายการทำงาน และสำรอง Deferred ได้อีก 1,000 รายการ พร้อมแจ้ง Overflow เมื่อเต็มทั้งสองส่วน
- ปรับการพัก Extractor ระหว่างเริ่ม Chat ใหม่ และปลุก Worker ทำต่อหลัง Chat จบ (ไม่ทำให้การส่งคำตอบต้องรอ)
- เมื่อผู้ใช้ Reject รายการอัตโนมัติ Nori จะไม่สร้างข้อสรุปหัวข้อเดิมกลับมาเองโดยไม่มีการแก้ไข
- ป้องกัน Model จัดความชอบเฉพาะ SessionGroup เป็น Global เมื่อ Source Quote ระบุขอบเขตเฉพาะกลุ่ม
- เพิ่มการคัดกรอง Credentials/อีเมล/ตัวเลขที่น่าจะเป็น Identifiers ก่อนสร้าง Profile Memory
- หน้า Group Memory แสดง Queue, Deferred, Completed, Failed, Skipped และปุ่ม Retry failed jobs รวมถึงสถานะผิดพลาดล่าสุด
- คง Global/Group Revision Integrity, EpiWeave, OngoingUnderstanding, การอนุมัติ Tool/Task และ Portable/Relocatable เดิม

## การทดสอบ
- Automated Node.js tests รวมทั้งบริบทระยะยาว (>500), Deferred saturation/recovery, rejected-topic veto, Chat preemption และ API retry
- Chromium Browser UI ของ Auto Memory และ Manual Correction
- การสกัดข้อมูลทดลองภาษาไทย/อังกฤษด้วย Ollama จริง
- Windows Portable ZIP แตกไปโฟลเดอร์อื่น รวม Runtime และยืนยันไม่มี Data ผู้ใช้ติดแพ็กเกจ

## ข้อจำกัด
ผลที่ AI สกัดคือความเข้าใจที่เปลี่ยนได้ ไม่ใช่ verified fact. การตรวจ Source Quote เป็นการตรวจคำอ้างว่าอยู่ในข้อความผู้ใช้จริง ไม่ใช่ตรวจความจริงหรือความถูกต้องทางความหมาย. Privacy filters เป็นแบบ best-effort ไม่ใช่ DLP สมบูรณ์. ข้อความจาก ChatGPT ภายนอกไม่ถูกดึงมาเอง.
