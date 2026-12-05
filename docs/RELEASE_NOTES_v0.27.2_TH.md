# Nori v0.27.2 — รองรับ LAN ผ่าน NORI_HOST พร้อมรหัสผ่าน

วันที่: 5 ธันวาคม 2026

## สิ่งที่แก้ไข

- แก้ข้อจำกัดของ `NORI_HOST` เดิมที่อนุญาตเฉพาะ `127.0.0.1` ให้รองรับ IPv4 ภายในที่ระบุชัดเจน เช่น `192.168.1.165`, `10.x.x.x` และ `172.16–31.x.x`. ค่าเริ่มต้นยังเป็น localhost เท่านั้น; **ไม่** อนุญาต `0.0.0.0` หรือ Public IP.
- เมื่อตั้ง LAN จะต้องมี **HTTP Basic authentication ทุกเส้นทาง** (หน้าเว็บ, Static Assets, Health และ API). ชื่อผู้ใช้ `nori`. ถ้าไม่ตั้ง `NORI_LAN_PASSWORD` สคริปต์เริ่มโปรแกรมสร้างรหัสผ่านสุ่มแบบเข้ารหัสที่คาดเดาได้ยาก และเก็บไว้ใน `Data/Runtime/lan-password.txt` พร้อม Windows ACL เฉพาะเจ้าของ. เมื่อเปิดใหม่จะใช้รหัสเดิม. หากตั้ง `NORI_LAN_PASSWORD` เองต้องยาวอย่างน้อย 16 UTF-8 bytes.
- แก้ `Start-Nori.cmd` ให้ตรวจ API Health ที่ **IP ของ LAN พร้อม Authorization** และบันทึก URL ที่ถูกต้องในสถานะโปรแกรม พร้อมยืนยัน PID และ Parent Process เหมือนเดิม.
- แก้ `Status-Nori.cmd` ให้ตรวจ Health ใน LAN ได้ โดยอ่านรหัสผ่านจาก Config หรือ `Data/Runtime/lan-password.txt`; `Stop-Nori.cmd` ยังทำงานโดยระบุตัวตนโปรเซสก่อนหยุด.
- อัปเดต `Config/Local.example.cmd` และ `docs/CONFIG_TH.md` ให้มีตัวอย่างการกำหนด `NORI_HOST` / `NORI_LAN_PASSWORD` ครบ **18 ค่า Environment Override** พร้อมคำอธิบายข้อจำกัด Firewall และความปลอดภัย.
- เพิ่มการทดสอบ Unit สำหรับ RFC1918 Binding / Auth / Wrong Host / Bad Password / CSRF, ทดสอบ HTTP จริงผ่าน IP ที่มีอยู่ และ Smoke ทดสอบ Start–Status–Stop จาก ZIP ที่ย้ายโฟลเดอร์ พร้อมเก็บ Data ทดลองแยกจากข้อมูลผู้ใช้.

## วิธีใช้

1. สร้างไฟล์ `Config/Local.cmd` (ห้ามแก้เฉพาะ `Local.example.cmd` เพราะ Nori ไม่อ่านไฟล์ตัวอย่าง) แล้วกำหนด:

   ~~~cmd
   @echo off
   set "NORI_HOST=192.168.1.165"
   set "NORI_PORT=8787"
   rem set "NORI_LAN_PASSWORD=REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD"
   ~~~

2. เปิด `Start-Nori.cmd`. รหัสผ่านจะถูกสร้างที่ `Data/Runtime/lan-password.txt` ถ้าไม่ได้ตั้งเอง; เปิดไฟล์บนเครื่องเจ้าของเพื่ออ่านค่า.
3. บนอุปกรณ์อื่นที่อยู่ใน LAN เดียวกัน เปิด `http://192.168.1.165:8787` ใช้ Username `nori` พร้อม Password ที่ตั้งไว้หรืออ่านจากไฟล์.
4. ถ้าเปลี่ยน Config ขณะโปรแกรมรันอยู่ ต้องใช้ `Stop-Nori.cmd` ก่อนเปิดใหม่.

**คำเตือน:** HTTP Basic ผ่าน HTTP **ไม่เข้ารหัส** รหัสผ่านหรือข้อมูลสนทนา ใช้ได้เฉพาะ LAN ที่เชื่อถือได้เท่านั้น ห้ามเปิดผ่าน Internet/Public Wi-Fi หรือทำ Port Forward. Windows Firewall อาจต้องอนุญาต TCP Port เฉพาะ Private Network โดยผู้ใช้เอง; Nori ไม่เปลี่ยน Firewall อัตโนมัติ. หากต้องใช้ผ่านเครือข่ายไม่เชื่อถือ โปรดใช้ HTTPS/TLS และการควบคุมการเข้าถึงเพิ่มเติม.

## ไฟล์ Release

- `Nori-v0.27.2-Portable-Windows-x64.zip` ชุด Full Portable รวม Node, Chromium, SearXNG Native และ Dependencies
- `Nori-v0.27.2-Documentation-TH.zip` คู่มือพร้อม Config ตัวอย่างทั้งหมด
- `Nori-v0.27.2-ReleaseNotes-TH.md` บันทึก Release
- `Nori-v0.27.2-SHA256.txt` รายการ Hash ตรวจสอบไฟล์

## หมายเหตุ

- Ollama/Model ยังคงอยู่นอกโฟลเดอร์ Nori ตามสถาปัตยกรรม.
- `Data` และ `Config/Local.cmd` เป็นข้อมูลเฉพาะเครื่อง ต้องไม่รวมใน ZIP สำหรับเผยแพร่.
- การทดสอบ LAN จากเครื่องที่รัน Server เองไม่ยืนยันว่าเครื่องอื่นผ่าน Firewall ได้ จึงต้องทดสอบเชื่อมต่อจากอีกอุปกรณ์หากจำเป็น.
