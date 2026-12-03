# Nori v0.16.0 — Two-Level Memory with Bounded Revision History
วันที่ 3 ธันวาคม 2026

## เพิ่มความสามารถ
- Global Memory และ SessionGroup Memory แยกกันสำหรับความชอบ สไตล์การสนทนา ข้อสังเกต และข้ออนุมาน
- Revision History ของ Memory ทั้งสองระดับ กำหนดจำนวนรุ่นก่อนหน้าอิสระตั้งแต่ 0 ถึง 50 (ค่าเริ่มต้น 5) และเก็บ Current เสมอ
- เมื่อเกินจำนวน ระบบลบ Revision เก่าที่สุดออกจาก JSON จริง
- อ่านประวัติ ตรวจ SHA-256 integrity และดูรุ่นเก่าแบบ Read-only พร้อม Optimistic Revision Check
- Legacy Global Memory ข้อมูลเดิมและพาธ Data/Global/memory.json ยังคงใช้งานได้โดยไม่เขียนทับเมื่ออ่าน
- แสดง Group Memory แยกจากปุ่ม OngoingUnderstanding ในหน้า UI
- ไม่เปลี่ยนระบบประวัติ OngoingUnderstanding ซึ่ง **ไม่ถูกตัดตามจำนวน Memory Retention** และไม่กระทบ EpiWeave

## ทดสอบ
- Automated suite รวมแบบตรวจ Memory (0/2/5 Revision), OU คง 9 Revision, API Isolation และ Legacy compatibility
- Chromium UI กับฐานข้อมูลทดสอบแยก
- Portable relocation acceptance จาก ZIP จริงก่อนเผยแพร่

## ข้อจำกัด
ยังไม่พัฒนา AI Auto Memory Update หรือรายละเอียด Provenance/Confidence รายข้อความ. การลบ SessionGroup อย่างจงใจตามระบบเดิมยังลบ Group Memory ของกลุ่มนั้นได้ แต่ไม่ใช่การลบ OU เพราะเกิน Revision.

คู่มือ: docs/TWO_LEVEL_MEMORY_TH.md และ docs/MEMORY_KNOWLEDGE_ARCHITECTURE_TH.md
