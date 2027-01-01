# Nori v0.47.28 — Pinned Portable Node/npm

- Nori มี Node.js 24.18.0 และ npm 11.16.0 จาก ZIP Windows-x64 ต้นทางที่ตรวจ SHA-256 ตรงแล้ว พร้อม license ของ npm และ dependencies ครบ
- ใช้ runtime ของ Nori อัตโนมัติใน Core และ Execution Workspace ไม่แก้ PATH ระบบ ไม่ติดตั้ง Node.js แบบ global และไม่เพิ่ม UtilityScripts ติดตั้ง Node ซ้ำ
- แยก npm cache/prefix/config ไปยัง Data หรือ RuntimeHome ใน Workspace ไม่ใช้ config บัญชีส่วนตัวโดยอัตโนมัติ
- npm install สำหรับ dependency ที่ยังไม่มีใน cache อาจต้องเชื่อมต่ออินเทอร์เน็ต; โปรแกรมที่ต้องพึ่งระบบหรือ runtime อื่นไม่ได้ถูกติดตั้งให้อัตโนมัติ
- Build จาก Node distribution รุ่นที่ตรงกับ scripts/node-runtime-lock.json หรือจาก portable base ที่มี npm tree ตรงกัน; ตรวจชุดไฟล์ก่อนและหลัง staging.
