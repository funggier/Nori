# Nori v0.25.7 — ตั้งค่า Plugin จาก UI ให้มีผลจริง

เผยแพร่ 4 ธันวาคม 2026

- หน้า **Plugins** ให้เลือก **ปิดใช้งาน**, **เปิดใช้งาน · Ask Before Use** หรือ **เปิดใช้งาน · Allow All** สำหรับ WebAccess และ LocalComputer จากรายการเดียว
- Nori บันทึกสถานะเปิดใช้งานและสิทธิ์พร้อมกันใน Workspace เมื่อยืนยันการเปลี่ยนโหมด ค่ามีผลทันทีในทุก Session ของ Workspace และยังอยู่หลังรีเฟรช
- Workspace ที่มีค่า Allow ค้างจากรุ่นก่อน ขณะที่ Plugin ปิดอยู่ จะแสดง **ปิดใช้งาน** สามารถเลือกโหมดเปิดใช้งานจากหน้า Plugins ได้เลย

## ดาวน์โหลดและอัปเดต

- `Nori-v0.25.7-Portable-Windows-x64.zip` มาพร้อม Node.js, Chromium และคู่มือใน `docs/`
- `Nori-v0.25.7-Documentation-TH.zip` รวมคู่มือภาษาไทยและเอกสาร Plugin
- แตก ZIP แล้วเปิด `Start-Nori.cmd` โดยให้ Ollama ทำงานแยกจาก Nori เมื่ออัปเดต ให้สำรองและเก็บ `Data/` และ `Config/` ของเดิมไว้

Nori Core ใช้ Apache-2.0 พร้อม NOTICE และใบอนุญาตของส่วนประกอบที่รวมมา ตรวจสอบได้ใน `THIRD_PARTY_LICENSES.md`
