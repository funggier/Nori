# Nori Portable — Start / Stop / Status

คำสั่งอยู่ที่โฟลเดอร์เดียวกับ Nori:
- **Start-Nori.cmd** — เปิด Core API เป็น Process แยก และจดบันทึก Process identity
- **Status-Nori.cmd** — ดูว่ากำลังทำงานหรือไม่, PID, URL และตรวจ Health API
- **Stop-Nori.cmd** — หยุด Process Nori ที่ตรวจสอบแล้วว่าเป็นตัวเดียวกับโฟลเดอร์นี้ รวมถึง Process ลูกที่ Nori เปิด
- **Build-Portable.ps1** — สร้าง ZIP พร้อม Runtime ของ Nori และชุด Start/Stop/Status

## หลักความปลอดภัย

- ข้อมูลตัวตน Process อยู่ที่ `Data/Runtime/nori-process.json` และบันทึก Log ในโฟลเดอร์เดียวกัน
- ก่อนสั่ง Stop ตรวจ PID, creation time และ command line ว่ารัน `src/server.js` จากโฟลเดอร์ Nori ที่เลือกจริง
- PID ที่หมดอายุหรือถูกนำไปใช้ใหม่จะไม่ถูกสั่งหยุด
- Start ซ้ำแล้วพบ Process เดิมจะไม่เปิดเพิ่ม; เมื่อ Stale State จะเก็บ Log และเริ่มใหม่โดยไม่หยุด Process อื่น
- หนึ่งโฟลเดอร์ Nori = หนึ่ง managed Core ตาม lifecycle ของ Start-Nori.cmd; หลายโฟลเดอร์ใช้ได้หากกำหนด Port ไม่ซ้ำ
- คำสั่งเหล่านี้ **ไม่สั่ง Start/Stop Ollama** ซึ่งเป็นบริการภายนอก

## การตั้งค่า

คัดลอก `Config/Local.example.cmd` ไปเป็น `Config/Local.cmd` หากต้องการกำหนด Port, URL Ollama หรือที่เก็บ Data.
ค่าเริ่มต้น Nori Web ใช้ `127.0.0.1:8787` (loopback only) และต่อ Ollama ที่ `127.0.0.1:11434` โดยแยก Process กัน

## ข้อจำกัด

- เมื่อ Server ถูกหยุดแบบ Force งานที่กำลังทำอาจถูกขัดจังหวะ; ยังไม่มี Recovery ของงาน Tool/Task แบบ Atomic/Idempotent ทั้งหมด
- ถ้ารัน `node src/server.js` เองโดยไม่ผ่าน Start-Nori.cmd ระบบ PID manager จะไม่ถือว่าเป็น Process ที่ตนเองเป็นเจ้าของและจะไม่หยุดให้อัตโนมัติ
- การตรวจ Process บน Windows ใช้ PowerShell 5.1, WMI/CIM และ taskkill; สคริปต์จัดการยังไม่ใช่ Cross-platform
- `Data/` ภายในโฟลเดอร์เป็นข้อมูลของผู้ใช้ ไม่ควรลบเมื่ออัปเดต
