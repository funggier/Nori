# Nori v0.28.0 · ทำงานต่อจากแชทและแก้การส่งคำสั่งผ่าน LAN

5 ธันวาคม 2026

- สั่ง เริ่ม และทำงานต่อจากแชทได้เลย Nori Core จัดการ Chat Ticket และ Checkpoint ให้ ทำงานหลายช่วงตามแนวทาง Direct, Lookup, Action และ Staged ของ CogentNexus-OpenClaw
- ถอดหน้า Tasks และปุ่มเลือกงานออกจาก Workspace และแชท ประวัติงานและหลักฐานเครื่องมือใช้ต่อได้จากข้อมูลเดิม
- Nori แบ่งงานหลายช่วงเป็นแผน 2–8 ช่วงตามลำดับ เก็บผลแต่ละช่วงและใช้จุดที่บันทึกไว้เมื่อผู้ใช้สั่ง **ทำต่อ**
- ถ้าผลเครื่องมือยังไม่ชัด Nori ใช้สิทธิ์เดิมเพื่อตรวจหลักฐานแบบอ่านอย่างเดียวและบอกผลในแชท การอนุมัติเครื่องมือในโหมด Ask ยังแสดงในแชท
- แก้หน้าแชทที่เปิดผ่าน HTTP บน LAN ให้สร้างรหัสคำขอได้ Nori Core รับคำสั่งและเรียก Ollama ฝั่งเซิร์ฟเวอร์ เมื่อรับคำสั่งแล้ว การปิดแท็บไม่หยุดงาน และเปิดประวัติเพื่ออ่านผลได้

## ใช้งานและอัปเกรด

- แตก Full Portable แล้วเปิด `Start-Nori.cmd` โปรไฟล์และโมเดล Ollama ใช้จากบริการ Ollama ที่ตั้งไว้ใน Nori
- เมื่อย้ายไปโฟลเดอร์รุ่นใหม่ ให้ปิด Nori ก่อน แล้วย้าย `Data/` และ `Config/Local.cmd` เดิมไปยังรุ่นใหม่เพื่อใช้ประวัติและการตั้งค่าเดิม
- การใช้ LAN ให้เปิด IP ของเครื่อง Nori ที่ตั้งผ่าน `NORI_HOST` และเข้าสู่ระบบด้วยบัญชี `nori` ใช้ค่า Ollama URL จากเครื่องที่รัน Nori ดู [คู่มือ Config](https://github.com/funggier/Nori/blob/v0.28.0/docs/CONFIG_TH.md) และ [คู่มือการทำงานต่อ](https://github.com/funggier/Nori/blob/v0.28.0/docs/DURABLE_TASKS_TH.md)

## ไฟล์ดาวน์โหลด

- `Nori-v0.28.0-Portable-Windows-x64.zip` รวม Node.js, Chromium, Chromium Headless Shell, SearXNG Native และ Plugin dependencies
- `Nori-v0.28.0-Documentation-TH.zip` รวมคู่มือและตัวอย่าง Config
- `Nori-v0.28.0-ReleaseNotes-TH.md`
- `Nori-v0.28.0-SHA256.txt`
