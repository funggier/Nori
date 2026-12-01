# Nori — Browser UI และ API-first Architecture (Draft)

**สถานะ 2026-12-01:** Nori 0.6.0 มี Core API แยกจาก Browser, SessionGroup/Ollama Chat, Local Computer MCP, Creative Apps (VGate) Tool Calling, OngoingUnderstanding SQLite รายกลุ่ม และหน้า Plugin Manager กับ Ask/Allow Approval แล้ว โดย Autonomous Task Scheduler, Cross-Session Handoff, Remote Auth และการ Synchronize OngoingUnderstanding กับบริการภายนอกยังไม่ implement

## ขอบเขต UI ที่ตกลง

- Browser เป็น Client ตัวแรก; ใช้งานคล้าย ChatGPT โดย Sidebar แสดง **SessionGroup เป็นโฟลเดอร์ และ Session อยู่ภายในกลุ่ม**
- **ไม่มีการสร้างแชทแบบ standalone นอก SessionGroup**; การเปิด Session ใหม่ต้องเลือกกลุ่มหรือสร้างกลุ่มก่อน
- เปิดหลาย SessionGroup และเลือกกลับไปแต่ละกลุ่มได้; เพิ่ม Session ในกลุ่มที่เปิดอยู่ได้ทันที
- SessionGroup เป็นขอบเขตของ Goal, Understanding, Task State และความสามารถที่เปิดใช้
- มี Global Memory สำหรับข้อมูลผู้ใช้ เช่น ความชอบและสไตล์การทำงาน แยกจาก OngoingUnderstanding ของแต่ละ SessionGroup
- มี Plugin Manager เดียวที่จัดการทั้ง Skill และ Tool พร้อมการเปิดใช้และสิทธิ์รายกลุ่ม
- Web UI ไม่ควรเป็นเจ้าของ state ของงาน; Refresh หรือออกจากหน้าเว็บต้องไม่ทำให้ Core หยุดงานที่ได้รับอนุญาตให้ทำต่อ

## องค์ประกอบ

```text
Browser Web UI
      |
      v
Nori Core HTTP API + Streaming Events
      |
      +-- SessionGroup / Session / Task & Checkpoint Manager
      +-- Global Memory & OngoingUnderstanding Adapter
      +-- Agent Runtime & Model Adapter
      +-- Unified Plugin Registry / Discovery / Tool Invocation
      +-- Policy / Permissions / Execution Audit
      |
      v
Local Persistent Data / External AI Models / Tool Providers
```

ทุกคำสั่งจาก Browser ต้องผ่าน API; เพื่อเปิดทางให้มี CLI, Desktop Client หรือ Remote Client ในอนาคตโดยไม่ต้องย้าย Business Logic จาก UI ออกใหม่

## รูปแบบ API เบื้องต้น (ยังไม่ใช่สัญญา API ที่ implement)

- HTTP JSON/REST สำหรับ CRUD ของ SessionGroup, Session, Settings, Plugin configuration
- Streaming response/events เสนอ SSE ในระยะเริ่มแรก; WebSocket เป็นทางเลือกในอนาคต
- API ต้องแสดงสถานะจริงหลัง reconnect: running, paused, pending approval, failure, completed ไม่ใช่สถานะจำลองเฉพาะหน้า Browser
- Authentication/authorization, LAN exposure, IP/Port configuration และ audit ต้องออกแบบก่อนเปิด API ให้เครื่องอื่นเข้าถึง
- Plugin selection เป็นส่วนหนึ่งของความสามารถ/สิทธิ์ราย SessionGroup ไม่ใช่การเปิด Tool ทุกชนิดพร้อมกันทั้งระบบ

## Data Ownership

- **Global:** ผู้ใช้, Global Preferences/Memory, Plugin install catalog, defaults
- **SessionGroup:** group metadata, Understanding key/revision, goals, enabled Plugin grants, workspace/tasks
- **Session:** message history, model usage, context references, checkpoints; session ที่จบไปไม่ลบ Group Understanding
- **Execution ledger:** operation IDs, pending/completed effects, evidence; ไม่ใช้ OngoingUnderstanding แทน task-state

## เกณฑ์ทดสอบเมื่อพัฒนา

1. สร้าง Group A/B แล้วแชทเฉพาะ Session ในแต่ละกลุ่ม
2. เพิ่ม Session ใน Group เดิมและเรียกคืนข้อมูลที่เกี่ยวข้อง
3. กลุ่ม A/B มี Understanding แยกกัน และ Global Memory ใช้ร่วมโดยไม่รั่วข้อมูลเฉพาะกลุ่ม
4. ปิด Browser เปิดใหม่/Refresh แล้วโหลดงานและสถานะจาก Core ได้ถูกต้อง
5. ผู้ใช้เปิด/ปิด Plugin รายกลุ่ม และ Skill กับ Tool แสดงอยู่ใน Registry เดียว
6. API ใช้งานแยกจาก Browser ได้โดยไม่จำเป็นต้องมี UI เปิดอยู่

## ยังไม่ตัดสินใจ

Framework ฝั่ง Web/API, ระบบ login, การแยก service/process, storage backend, นโยบาย session concurrency, รูปแบบ stream protocol ฉบับสมบูรณ์
