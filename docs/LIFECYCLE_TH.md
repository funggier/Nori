# Nori Portable — Start / Stop / Status

คำสั่งอยู่ที่โฟลเดอร์เดียวกับ Nori:
- **Start-Nori.cmd** — เปิด Core API เป็น Process แยก และจดบันทึก Process identity
- **Start-Nori-8898.cmd** — Launcher ตัวอย่างสำหรับ LAN พอร์ต 8898 พร้อม ChatGPT-MCP; ต้องแก้ Host/password ให้ตรงกับเครื่องก่อนใช้ และสามารถ override ผ่าน `Config/Local.cmd`.
- **Status-Nori.cmd** — ดูว่ากำลังทำงานหรือไม่, PID, URL และตรวจ Health API
- **Stop-Nori.cmd** — หยุด Process Tree ทั้งหมดที่สืบทอดจาก Core ของโฟลเดอร์นี้ โดยตรวจ PID และ Creation Time ของแต่ละ Process ก่อนปิด
- **Build-Portable.ps1** — สร้าง ZIP พร้อม Runtime ของ Nori และชุด Start/Stop/Status

## หลักความปลอดภัย

- ข้อมูลตัวตน Process อยู่ที่ `Data/Runtime/nori-process.json` และบันทึก Log ในโฟลเดอร์เดียวกัน
- ก่อนสั่ง Stop ตรวจ PID, creation time และ command line ว่ารัน `src/server.js` จากโฟลเดอร์ Nori ที่เลือกจริง จากนั้น snapshot Process Tree และตรวจ Creation Time ของ PID ลูกทุกตัวก่อนสั่งปิด
- PID ที่หมดอายุหรือถูกนำไปใช้ใหม่จะไม่ถูกสั่งหยุด ทั้ง Root และ Process ลูก
- Stop ปิด Process ลูกจากชั้นลึกสุดขึ้นมาก่อน แล้วใช้ Windows `taskkill /T` กวาด Tree ที่อาจเกิดขึ้นระหว่าง Shutdown และตรวจซ้ำว่า PID ที่เป็นเจ้าของทั้งหมดสิ้นสุดแล้วก่อนลบ state
- หากยังมี Process ที่ยืนยันว่าเป็นของ Nori ทำงานอยู่ Stop จะรายงาน PID ที่เหลือและไม่รายงานความสำเร็จ
- Start ซ้ำแล้วพบ Process เดิมจะไม่เปิดเพิ่ม; เมื่อ Stale State จะเก็บ Log และเริ่มใหม่โดยไม่หยุด Process อื่น
- หนึ่งโฟลเดอร์ Nori = หนึ่ง managed Core ตาม lifecycle ของ Start-Nori.cmd; หลายโฟลเดอร์ใช้ได้หากกำหนด Port ไม่ซ้ำ
- คำสั่งเหล่านี้ **ไม่สั่ง Start/Stop Ollama** ซึ่งเป็นบริการภายนอก

## การตั้งค่า

คัดลอก `Config/Local.example.cmd` ไปเป็น `Config/Local.cmd` หากต้องการกำหนด Port, URL Ollama หรือที่เก็บ Data.
ค่าเริ่มต้น Nori Web ใช้ `127.0.0.1:8787` (loopback only) และต่อ Ollama ที่ `127.0.0.1:11434` โดยแยก Process กัน

## ข้อจำกัด

- Stop เป็นการปิด Process Tree แบบ Force; งานที่กำลังทำและ MCP child processes จะถูกขัดจังหวะ
- Process ที่ Nori เปิดแล้วถูกย้ายออกจาก Windows parent-child tree โดยโปรแกรมภายนอกอาจไม่สามารถระบุความเป็นเจ้าของได้อย่างปลอดภัย
- ถ้ารัน `node src/server.js` เองโดยไม่ผ่าน Start-Nori.cmd ระบบ PID manager จะไม่ถือว่าเป็น Process ที่ตนเองเป็นเจ้าของและจะไม่หยุดให้อัตโนมัติ
- การตรวจ Process บน Windows ใช้ PowerShell 5.1, WMI/CIM และ taskkill; สคริปต์จัดการยังไม่ใช่ Cross-platform
- `Data/` ภายในโฟลเดอร์เป็นข้อมูลของผู้ใช้ ไม่ควรลบเมื่ออัปเดต
