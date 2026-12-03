# Nori v0.20.0 — Long Session Context & Historical Paging

## ความสามารถใหม่
- Chat แบบโหลดข้อความย้อนหลังเป็นหน้า หน้าละ 80 ข้อความ กด Load earlier messages ได้แม้ประวัติยาวกว่า 500 ข้อความ
- Cursor ผูก Message ID จริง; เพิ่มข้อความใหม่ระหว่างโหลดประวัติเก่าจะไม่ทำให้หน้าเก่าเลื่อนหรือซ้ำ
- Core อ่าน JSONL จากท้ายไฟล์ด้วย chunk และแปลง UTF-8 เมื่อครบ Record โดยไม่ต้องโหลด transcript ทั้งหมดเข้า RAM
- เพิ่มความสามารถ EpiWeave Session Context Knowledge Import ให้เลือกข้อความย้อนหลังได้จากทั้ง Session ด้วย Offset 0–100000 (ไม่จำกัด newest500), จำกัดการสกัดแต่ละครั้ง 1–30 ข้อความ
- ป้องกัน Preview ที่ข้อมูลต้นทางเปลี่ยน ไม่ให้เขียนความรู้จาก Preview เก่าที่อ้างอิงข้อความต่างไป
- ยังคงเส้นทาง GET /messages แบบเดิมสำหรับ Client เก่า, การแยก Scope Session/Group, และ Model/Provider/Message Source provenance

## ความปลอดภัย/ความเข้ากันได้
- **EpiWeave ยังคงต้องเลือกและยืนยัน Global Knowledge Sharing** ก่อนเขียนข้อมูล ไม่เปลี่ยน Task/Tool Permissions
- **Automatic Profile Memory ยังเรียนรู้อัตโนมัติโดยไม่ต้อง Review ทีละรายการ** ตามแนวทาง Nori v0.18–0.19
- ไม่มี Data ของผู้ใช้ใน Portable ZIP; สำรอง Data/Config ก่อนอัปเกรดของจริง
- ไม่มีการสแกนประวัติ ChatGPT ภายนอกโดยไม่อนุญาต

## การทดสอบ
Node.js Regression, Chromium Chat Paging/Context Import, เอกสาร/Runtime Windows Portable, และ Relocation Acceptance; อ่านรายละเอียดผลจริงจากหลักฐานประกอบการ Release

## ข้อจำกัด
ยังไม่ใช่ระบบ Automatic Context Rollover หรือการทำให้ Model มองเห็นทุกข้อความย้อนหลังใน Prompt ใน Turn เดียว การอ่าน Context ทั้ง Session เพื่อ Preview ต้องอ่านข้อมูลบนดิสก์ตามจำนวน Record (ใช้หน่วยความจำแบบ bounded แต่ไม่ใช่ O(1) latency).
