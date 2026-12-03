# Nori v0.25.2 — Windows Deploy และ API Health Version

## การแก้ไขหลัก

- สืบทอดการแก้ปัญหาจาก v0.25.1: เมื่อเปิด Nori ผ่าน PowerShell/ตัวเรียก Deploy ที่ Redirect stdout/stderr แล้ว Core เริ่มสำเร็จ ตัวเรียกต้องจบได้จริง ไม่ถูก Process Node ที่ยังทำงานอยู่ถือ Pipe ค้าง
- แก้ปัญหาใหม่ที่ตรวจพบระหว่าง Deploy v0.25.1: `GET /api/health` เคยแสดงหมายเลข `0.25.0` แบบเขียนค่าคงที่ แม้ไฟล์ `package.json` เป็น `0.25.1` ทำให้เครื่องมือ Deploy ตรวจรุ่นแล้วจบด้วย Error
- เปลี่ยนให้ Nori Core อ่าน Version จาก `package.json` ของแพ็กเกจที่เปิดจริง จึงไม่ต้องแก้ Version ซ้ำในไฟล์ Server เมื่อออกรุ่นใหม่
- เพิ่ม Regression Test ยืนยันว่า `/api/health.version` ต้องตรงกับ `package.json.version` ทุกครั้ง

## การตรวจสอบ

- Windows Start/Stop/Repeated Start, Wrapper Exit/EOF, Log, PID Identity และย้ายโฟลเดอร์ที่มีช่องว่างในชื่อ ด้วย Data ทดสอบแยกต่างหาก
- ทดสอบ API Health Version ให้ตรงกับไฟล์แพ็กเกจทั้งใน Source และ Portable
- ตรวจ Portable ZIP ให้มี Runtime, Script, Docs และไม่มี Data/Credential ของผู้ใช้; ตรวจ SHA256 ก่อนเผยแพร่

## การอัปเดต

ใช้ Portable ZIP แบบเดิม ข้อมูล Memory, OngoingUnderstanding, SessionGroup และการตั้งค่าที่อยู่ภายใต้ `Data/Config` เดิมต้องถูกสำรองและคงไว้ระหว่างอัปเดต ไม่ต้องรีเซ็ตข้อมูลหรือหยุด Ollama
