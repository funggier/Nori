# Nori v0.43.5 — Resource-scoped uncertainty recovery

วันที่ 18 ธันวาคม 2026

## สิ่งที่เปลี่ยน
- เปลี่ยน Understanding Core Effect Journal จากการบล็อก mutation ทั้งหมดเมื่อมีผลลัพธ์ uncertain ให้ตรวจความขัดแย้งตาม resource ที่ระบุได้
- หาก uncertain effect และ action ใหม่มี resource identity ที่ตรวจสอบได้และเป็นคนละ resource จะอนุญาตให้ทำงานต่อได้ภายใต้สิทธิ์เดิม
- หากเป็น resource เดียวกัน หรือไม่สามารถระบุ resource ของ effect เก่าได้อย่างเชื่อถือ จะยังบล็อก mutation และต้องตรวจสอบก่อน
- ตรวจ conflict ซ้ำในช่วง dispatch เพื่อป้องกันสถานะเปลี่ยนระหว่างเตรียม action กับการ dispatch
- ปรับคำแนะนำ Understanding ให้ระบุขอบเขตการบล็อกอย่างถูกต้อง: ห้าม replay หรือแก้ resource ที่ยัง uncertain แต่ไม่ควรหยุดงานอิสระทั้งหมด
- แก้ LocalComputer path comparison บน Windows ให้รองรับ extended-length path จาก fs.realpath โดยยังคงตรวจ canonical root และขอบเขต directory
- เพิ่ม regression tests สำหรับ same-resource blocking, independent-resource continuation และ Windows extended-length path

## หลักความปลอดภัย
- Readback ที่ตรงกับ expected postcondition เท่านั้นจึงยืนยันเป็น succeeded
- Readback ที่ไม่ตรง, ไม่มีไฟล์, path ไม่ตรง, ผลไม่เสถียร หรือไม่มีสิทธิ์ตรวจ จะไม่ถูกตีความเป็น success
- Effect ที่ไม่ทราบ resource identity ยังคงใช้ conservative global block เพื่อป้องกันการทำซ้ำผลข้างเคียงโดยไม่ตั้งใจ
- การอนุญาตให้ทำงานกับ resource อื่นไม่ได้เพิ่มสิทธิ์ Plugin หรือข้าม Ask/Disabled, Tool Broker, write-ahead journal หรือคำสั่ง Stop
- การ normalize Windows path ใช้เพื่อเปรียบเทียบ identity เท่านั้น ไม่ได้ขยายขอบเขต path ที่อนุญาต

## การตรวจสอบ
- Full local test suite: **423 passed, 0 failed** (npm test, Node.js v24.18.0)
- git diff --check: ผ่าน
- GitHub Actions exact-commit CI: ต้องผ่านก่อนสร้าง Tag/Release
- Portable package: สร้างจาก portable base ที่ตรวจสอบแล้ว พร้อม bundled Chromium launch smoke test

## ขอบเขต
- ไม่อัปเดตหรือแก้ไข Data/เว็บไซต์ที่ PC-II ในขั้นตอนออก Release
- ไม่รวม user Data, credentials หรือ local configuration ใน portable package
