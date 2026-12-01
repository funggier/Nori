# Nori — Decision Log

วันที่เริ่มโครงการ: 2026-12-01
อัปเดตเอกสารสถาปัตยกรรม: 2026-12-01

## สิ่งที่ยืนยันจากการสนทนา

- โปรเจกต์ **Nori** ที่ `T:\Space\Projects\ProjectsAI\Nori` และ GitHub `funggier/Nori`
- สร้าง Agent Core เองแบบ minimal/modular ไม่ใช้การดัดแปลง Agent Framework ขนาดใหญ่เป็นฐาน
- Model-agnostic ไม่ฝึกโมเดลใหม่จากศูนย์ในระยะเริ่มต้น
- **API-first, Browser-first**: Web UI ChatGPT-like เป็น Client แรก; Logic และ State อยู่ที่ Core/API
- **SessionGroup-only**: กลุ่มเป็นโฟลเดอร์และมี Session ย่อย; ไม่มี standalone chats; เปิดหลาย Group และสร้าง Session ภายใน Group ได้
- **Global Memory** สำหรับความชอบ/สไตล์ผู้ใช้; **OngoingUnderstanding ต่อ SessionGroup** แยกกัน; Task Ledger/Checkpoint เป็นคนละส่วนกับ Understanding
- **Unified Plugin System**: Skill และ Tool เป็นความสามารถในระบบ Plugin เดียวกัน ไม่สร้าง Skill Registry แยก
- Plugin มี **Skill Only / Tool Only / Skill + Tools**, และทุกแบบมี `skill.md` เป็นจุดค้นพบ/คู่มือ (Tool-only ไม่จำเป็นต้องมี workflow skill)
- ค้นหาความสามารถแบบ **description-first**: คัด candidate จาก metadata → อ่าน `skill.md` ที่ตรงความต้องการ → โหลด reference/tool schema เท่าที่ต้องใช้ → ตรวจสิทธิ์ก่อน invoke
- Plugin มีสิทธิ์เปิดใช้และใช้เครื่องมือราย SessionGroup โดยการติดตั้งไม่ใช่การอนุญาตทั้งหมด
- สามารถใช้ความสามารถข้าม Plugin ได้ โดย Skill-only สามารถอาศัย Tool Plugin ที่เหมาะสม
- รูปแบบ Portable/Relocatable เป็นเป้าหมาย และต้องแจ้งข้อยกเว้นหากทำไม่ได้
- ROAS และ Autonomous Research เป็นความสามารถระยะยาว ยังไม่ใช่งาน Implement ในรอบเตรียมงานนี้

## ข้อเสนอที่ยังต้องทดสอบ/ตัดสินใจ

- Language/Framework สำหรับ Core, API, Web UI และ Database
- รูปแบบ Login, LAN/IP/Port และการควบคุมระยะไกล
- Streaming transport (SSE เป็นข้อเสนอเบื้องต้น), API schema
- Plugin manifest schema/versioning, format ของ skill.md metadata และ security model รายละเอียด
- Storage layout, plugin package format, dependency handling, sandboxing
- License และ Release policy

## สถานะ

**Design documentation only**: บันทึกการตัดสินใจและสถาปัตยกรรม ยังไม่มีการ implement Core, UI, Plugin Manager, Model Adapter หรือเชื่อม Tool ใดให้ Nori ใช้งานจริง
