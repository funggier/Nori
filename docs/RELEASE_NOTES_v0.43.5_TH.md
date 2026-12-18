# Nori v0.43.5 — Resource-scoped uncertainty recovery

วันที่ 18 ธันวาคม 2026

## สิ่งที่เปลี่ยน
- เปลี่ยน Understanding Core Effect Journal จากการบล็อก mutation ทั้งหมดเมื่อมีผลลัพธ์ uncertain ให้ตรวจความขัดแย้งตาม resource ที่ระบุได้
- หาก uncertain effect และ action ใหม่มี resource identity ที่ตรวจสอบได้และเป็นคนละ resource จะอนุญาตให้ทำงานต่อได้ภายใต้สิทธิ์เดิม
- หากเป็น resource เดียวกัน หรือไม่สามารถระบุ resource ของ effect เก่าได้อย่างเชื่อถือ จะยังบล็อก mutation และต้องตรวจสอบก่อน
- ตรวจ conflict ซ้ำในช่วง dispatch เพื่อป้องกันสถานะเปลี่ยนระหว่างเตรียม action กับการ dispatch
- ปรับคำแนะนำ Understanding ให้ระบุขอบเขตการบล็อกอย่างถูกต้อง: ห้าม replay หรือแก้ resource ที่ยัง uncertain แต่ไม่ควรหยุดงานอิสระทั้งหมด
- เพิ่ม regression test ครอบคลุมกรณีเขียนไฟล์คนละ resource ได้ ขณะที่การเขียนทับ resource ที่ยัง uncertain ถูกปฏิเสธ

## หลักความปลอดภัย
- Readback ที่ตรงกับ expected postcondition เท่านั้นจึงยืนยันเป็น succeeded
- Readback ที่ไม่ตรง, ไม่มีไฟล์, path ไม่ตรง, ผลไม่เสถียร หรือไม่มีสิทธิ์ตรวจ จะไม่ถูกตีความเป็น success
- Effect ที่ไม่ทราบ resource identity ยังคงใช้ conservative global block เพื่อป้องกันการทำซ้ำผลข้างเคียงโดยไม่ตั้งใจ
- การอนุญาตให้ทำงานกับ resource อื่นไม่ได้เพิ่มสิทธิ์ Plugin หรือข้าม Ask/Disabled, Tool Broker, write-ahead journal หรือคำสั่ง Stop

## การตรวจสอบ
- Regression coverage: same-resource blocking และ independent-resource continuation
- Full local test suite: **422 passed, 0 failed** (npm test, Node.js v24.18.0)
- git diff --check: ผ่าน
- GitHub Actions exact-commit CI: รอผลหลัง push release commit
- Portable package: กำลังตรวจสอบจาก verified portable base; ยังไม่ประกาศว่า build ผ่านจนกว่าจะได้ผลตรวจครบ

## ขอบเขต
- ไม่อัปเดตหรือแก้ไข Data/เว็บไซต์ที่ PC-II ในขั้นตอนออก Release
- ไม่รวม user Data, credentials หรือ local configuration ใน portable package
