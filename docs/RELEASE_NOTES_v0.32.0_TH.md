# Nori v0.32.0

8 ธันวาคม 2026

## กำหนดพอร์ต SearXNG ในตัว

เพิ่มบรรทัดนี้ใน `Config/Local.cmd` แล้วปิดและเปิด Nori ใหม่

```cmd
set "NORI_SEARXNG_PORT=8080"
```

เมื่อเริ่ม SearXNG จากหน้า Plugins หรือค้นหาครั้งแรก บริการจะฟังที่ `127.0.0.1:8080` ถ้าพอร์ตเปิดไม่ได้ Nori จะแจ้งข้อผิดพลาด ถ้าเว้นว่างหรือตั้งเป็น `0` ระบบจะเลือกพอร์ตว่างโดยอัตโนมัติ โหมดเชื่อมเซิร์ฟเวอร์ SearXNG ของตัวเองยังใช้ URL ในหน้าปลั๊กอิน

## Self-Evolution สำหรับสภาพแวดล้อมทดลอง

- เตรียมสำเนาซอร์สเพื่อทดลองแก้ไขและทดสอบ ก่อนนำ Candidate ไปใช้กับ A/B Supervisor ในโฟลเดอร์ทดลอง
- Supervisor รอ Core จบงานที่กำลังทำและตรวจผล Tool ที่บันทึกใน Task ถ้ายังยืนยันไม่ได้ Core เดิมจะกลับมารับงาน
- สำรอง SQLite พร้อมข้อมูลที่ commit แล้วใน WAL เก็บ Data ต้นฉบับไว้ระหว่างทดสอบ Candidate และคืน Data ก่อนเปิด Core เดิมเมื่อ Candidate ล้มเหลว
- การสลับ A/B ต้องใช้โฟลเดอร์ทดลองที่ทำเครื่องหมายกำกับ การอัปเกรดตัวติดตั้งจริงอัตโนมัติยังอยู่ระหว่างพัฒนา
- `NORI_TRUSTED_AGENT=1` เป็นตัวเลือกเปิด Plugin ที่ระบุในคู่มือและให้ Allow All เป็นค่าเริ่มต้นสำหรับ Workspace การตั้งค่าปิดหรือ Ask ที่ระบุไว้แล้วใน Workspace ยังคงมีผล

## ดาวน์โหลดและใช้งาน

- `Nori-v0.32.0-Portable-Windows-x64.zip` รวม Node.js, Chromium, Chromium Headless Shell, SearXNG และ Runtime สำหรับไฟล์แนบ
- `Nori-v0.32.0-Documentation-TH.zip` รวมคู่มือภาษาไทย
- `Nori-v0.32.0-ReleaseNotes-TH.md` รายละเอียดเวอร์ชัน
- `Nori-v0.32.0-SHA256.txt` ค่าแฮชไฟล์

แตก Portable ZIP ไปยังโฟลเดอร์ที่ต้องการแล้วเปิด `Start-Nori.cmd` หากต้องการย้ายข้อมูลจากรุ่นเดิม ให้ปิด Nori รุ่นเดิมก่อนและคัดลอก `Data/` กับ `Config/Local.cmd` ไปยังโฟลเดอร์ใหม่

[คู่มือ Config](https://github.com/funggier/Nori/blob/v0.32.0/docs/CONFIG_TH.md) · [คู่มือ A/B Supervisor](https://github.com/funggier/Nori/blob/v0.32.0/docs/SELF_EVOLUTION_SUPERVISOR_TH.md)
