# Nori v0.25.1 — แก้ปัญหา Deploy/Start Script ค้าง (Windows)

## สิ่งที่แก้ไข

- แก้เหตุการณ์เปิด Nori สำเร็จแล้ว แต่ PowerShell/ตัวเรียก Deploy ไม่ปิดหรือคืนผลลัพธ์ เมื่อคำสั่ง Start-Nori.cmd ถูกเรียกผ่านการ Redirect stdout/stderr ของ PowerShell ภายนอก เช่น automation และ pipeline
- ปรับให้ตัวเปิด Node ใช้ CMD supervisor แบบแยกการสืบทอดท่อข้อมูล (ShellExecute) และส่ง stdout/stderr ของ Node ไปยังไฟล์ Log ใน Data/Runtime ตามเดิม โดยไม่ทำให้ตัวเรียกค้าง
- ตรวจสอบ PID ของ **Node จริง** ด้วย Process Parent, ExecutablePath, server entry, creation time และ HTTP health ก่อนบันทึก Process state; Stop-Nori.cmd ยังหยุดเฉพาะ Nori Core ในโฟลเดอร์นี้ ไม่หยุด Ollama
- เพิ่มทดสอบ Windows สำหรับเปิด Start-Nori.cmd ผ่าน PowerShell ที่ Redirect Output, ตรวจ EOF/Exit Code, เริ่มซ้ำไม่ซ้อน, Log, API/PID identity และ Stop พร้อมทดสอบย้ายโฟลเดอร์ที่มีช่องว่าง
- เพิ่มรายการตรวจไฟล์ตัวเปิดใหม่ใน Portable Builder และ Portable Lifecycle Smoke Test

## ข้อจำกัดและความปลอดภัย

- ทดสอบด้วย Session/Data ที่สร้างแยกและลบออกหลังทดสอบ ไม่ใช้ Workspace จริงในการทดสอบ
- ตัวติดตั้งยังเป็น Portable ZIP ไม่มีขั้นตอนแก้ Registry หรือ Windows Driver
- เครื่องมืออื่นและ AI Model Provider ยังคงใช้สิทธิ์เดิม; ไม่มีการเพิ่ม Permission
- การตรวจงานแชทข้าม Session และการดำเนินงานต่อแบบอัตโนมัติในโครงการจริงยังเป็นงาน P1 ตาม docs/ROADMAP_TH.md

## การเริ่มและหยุด

เรียก `Start-Nori.cmd` เพื่อเปิด `Status-Nori.cmd` เพื่อดูสถานะ และ `Stop-Nori.cmd` เพื่อหยุด Nori Core ที่เป็นของโฟลเดอร์นี้เท่านั้น

**การอัปเดตจาก v0.25.0:** สำรอง Data/Config และตรวจสอบก่อนอัปเดตเสมอ การอัปเดตไม่จำเป็นต้องลบหรือรีเซ็ต Memory/OngoingUnderstanding
