# Nori v0.43.3 — Unlimited model work time

ผู้ใช้สามารถเลือกไม่จำกัดเวลารอโมเดลแทนการคาดการณ์ว่าจะทำงานเสร็จภายในกี่นาที

## การเปลี่ยนแปลง

- `NORI_OLLAMA_LOAD_TIMEOUT_MS=0` หมายถึงไม่จำกัดเวลา idle ของการสร้างคำตอบ รวมช่วงโหลดโมเดล ประมวลผล prompt การรอ HTTP headers และช่องว่างระหว่างข้อมูลสตรีม เป็นค่าเริ่มต้นเมื่อไม่ได้ตั้งค่า
- `NORI_AUTOMEMORY_TIMEOUT_MS=0` หมายถึงไม่จำกัดงบเวลาของ Automatic Memory Worker เป็นค่าเริ่มต้นเมื่อไม่ได้ตั้งค่า
- ค่าบวกเดิมยังมีผลตามขอบเขตเดิม (Ollama 30000–2147483647 ms; Automatic Memory 10000–180000 ms) ไม่มีการเปลี่ยนค่าบวกที่ผู้ใช้ตั้งเอง
- Stop, live steering, การยกเลิกเมื่อมี Chat ใหม่ การปิด Memory และการปิดโปรแกรมยังทำงานตามเดิม การขาดการเชื่อมต่อหรือข้อผิดพลาดจริงยังรายงาน ไม่ส่งงานที่ไม่แน่นอนซ้ำโดยอัตโนมัติ
- ไม่แก้ Model, Context, จำนวนรอบ หรือสิทธิ์ Tools และไม่เพิ่ม invocation

ตัวอย่างใน Config/Local.cmd หรือ launcher เฉพาะเครื่อง:

```bat
set "NORI_OLLAMA_LOAD_TIMEOUT_MS=0"
set "NORI_AUTOMEMORY_TIMEOUT_MS=0"
```

จากนั้นเริ่มโปรแกรมใหม่ ค่า 0 ไม่ใช่การรับประกันความสำเร็จหรือการรอดจาก network/OS/hosted provider ข้อจำกัดอื่น ๆ; เมื่อเซิร์ฟเวอร์ค้างแต่ไม่ส่งข้อผิดพลาด ผู้ใช้สามารถ Stop ได้ งานตรวจสถานะ การเข้าถึงเครือข่ายและ legacy flows ยังมีขอบเขตเวลาของตัวเอง การรอไม่จำกัดไม่เปิดสิทธิ์เครื่องมืออัตโนมัติ

เพิ่ม test ยืนยัน default/explicit 0 ผ่าน HTTP fixture ที่รอ headers และ body/stream เกิน deadline เดิมที่เร่งเวลาไว้, ตรวจ Stop ก่อนและหลัง headers และความล้มเหลวเมื่อ connection ตัดจริง, ตรวจ positive timeout และ Automatic Memory preemption/recovery.
