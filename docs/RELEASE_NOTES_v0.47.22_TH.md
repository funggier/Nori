# Nori v0.47.22 — Persistent Role Configuration

Stable Windows x64 Portable · 1 มกราคม 2027

## การตั้งค่าที่เข้าใจง่ายขึ้น

เลือก Provider / Model จากหน้าแชทเพียงจุดเดียวเสมอ:

- **Unified (1 โมเดล):** โมเดลหน้าแชทพูดคุย ทำความเข้าใจ และทำงานทั้งหมด
- **Split Conversation (2 โมเดล):** โมเดลหน้าแชททำหน้าที่ Conversation; โมเดล Understander + Supervisor + Worker ทำความเข้าใจ ควบคุม และลงมือทำงานเอง
- **Split All Roles (3 โมเดล):** โมเดลหน้าแชททำหน้าที่ Conversation; โมเดล Understander + Supervisor ควบคุมและมอบหมายงานให้ Worker Main Subagent

ใน Group Settings และ Role Configuration Default เหลือสองช่อง ตามลำดับ:

1. **Understander + Supervisor + Worker Provider / Model** — ใช้ทั้งโหมดสองและสามโมเดล; ในโหมดสามทำหน้าที่ทำความเข้าใจและควบคุมงานเท่านั้น
2. **Worker Main Subagent Provider / Model** — ใช้เฉพาะโหมดสามโมเดล

ทั้งสองช่องบันทึกค่าถาวรแม้ยังไม่ได้ใช้จริง เมื่อสลับโหมดหรือเปิดโปรแกรมใหม่จึงไม่ต้องกำหนดซ้ำ. โมเดลหน้าแชทเปลี่ยนได้แม้บทบาทเบื้องหลังทำงานอยู่ โดยไม่เปลี่ยนโมเดลหรือขัดจังหวะงาน Supervisor/Worker ที่กำลังรัน; ไม่เปลี่ยนระหว่างที่ Conversation กำลังตอบ.

Default ใช้กับ Group ใหม่เท่านั้น ไม่เปลี่ยนค่า Group เดิม ตรวจ revision ก่อนบันทึก และแยกจาก Subagent Model Execution / Generation Process Scheduler.

## การอัปเกรด

ปิด Nori รุ่นเดิมด้วย Stop-Nori.cmd แล้วคัดลอก Data ทั้งโฟลเดอร์ไปยังรุ่นใหม่ก่อนเปิด Start-Nori.cmd; เก็บสำเนารุ่นเดิมไว้ก่อน. ค่า working ในโหมดสองโมเดลของ v0.47.21 ย้ายเป็น Understander + Supervisor โดยไม่ทับ Worker ที่ตั้งไว้แยกต่างหาก. ค่า Conversation ใน Role Configuration เดิมจะไม่ถูกนำมาใช้แล้ว ระบบใช้โมเดลที่บันทึกไว้ในหน้าแชทแทน; ตรวจสอบตัวเลือกหน้าแชทหลังอัปเกรด. ข้อมูล Session, ประวัติและสิทธิ์เดิมไม่ถูกลบ.

## ขอบเขต

ยังไม่มี Realtime Voice และไม่มีการเปลี่ยนสิทธิ์ Provider Images จาก v0.47.21. ผล qualification ของไฟล์ Release จริงและ exact GitHub CI จะระบุใน ReleaseNotes-TH.md พร้อมไฟล์ตรวจสอบ SHA256.
