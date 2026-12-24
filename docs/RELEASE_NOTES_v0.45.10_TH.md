# Nori v0.45.10 — Session-owned Work และ Persistent UI State

## สรุป

แก้ปัญหา Work Progress หายจากหน้าเว็บหลัง Refresh โดยเปลี่ยนให้ Core เป็นแหล่งข้อมูลจริงของสถานะงานทั้งหมด หน้าเว็บทำหน้าที่อ่านและแสดงผลจาก Session และ Durable Task Storage เท่านั้น ไม่ต้องอาศัย browser memory หรือรอให้โมเดลส่ง progress ซ้ำ

## การเปลี่ยนแปลงหลัก

### Work Items ผูกกับ Session

- เพิ่ม current owner `sessionId` ให้ Durable Task แยกจาก `originSessionId` ซึ่งเก็บแหล่งกำเนิด
- Session GET ส่ง `workItems` ทั้งหมดกลับมา ไม่จำกัดเฉพาะ Task ที่กำลัง running
- Work Progress UI สร้างใหม่จากข้อมูล Task ที่บันทึกไว้ จึงยังแสดงได้หลัง Refresh และเมื่อ Session ไม่ได้กำลังทำงาน
- Task discovery, prompt context, Task control และ automatic Context rollover ใช้ขอบเขต Session
- API สร้างและ list Work Items ต้องระบุ Session ID
- ปฏิเสธการเริ่ม Task จาก Session อื่นโดยไม่มี Handoff ที่ยืนยันแล้ว

### Handoff และการลบ

- Context Handoff ย้าย ownership ของ Task ไปยัง Successor Session โดยรักษา Task ID และ Tool Action Ledger เดิม ไม่ clone และไม่ replay
- ลบ Session เจ้าของงานแล้วลบ Work Items ของ Session นั้นด้วย
- ลบ Session ต้นทางหลัง Handoff แล้ว Work Item ที่ย้ายไป Successor ยังคงอยู่
- ปฏิเสธการลบ Session ที่ยังมี Task กำลัง running
- ลบ SessionGroup ยังคงลบข้อมูลทั้งหมดภายในกลุ่ม

### Context Handoff counter

- เพิ่ม `contextHandoffCount` ใน Session record
- แสดงจำนวน Context handoff ในหน้าเว็บ
- นับทั้งการสร้าง Successor Session และการ compact Context ภายใน Session เดิม
- ใช้ idempotency key เพื่อป้องกันการนับซ้ำ

### ความปลอดภัย

- คง write-ahead Tool Action journal และ no-replay behavior
- uncertain side effects ต้อง reconcile ด้วยหลักฐาน ไม่อนุมานจากการ Refresh
- Work Item ของ Session อื่นไม่ถูกนำมาแสดงหรือเลือกเป็นงานปัจจุบันโดยอัตโนมัติ

## เอกสาร

- `docs/DURABLE_TASKS_TH.md`
- `docs/SESSION_STATE_PERSISTENCE_TH.md`

## Verification

ผลทดสอบเต็มชุดและ Portable acceptance จะระบุใน GitHub Release หลังทดสอบกับ Commit และ Runtime ที่ตรงกัน
