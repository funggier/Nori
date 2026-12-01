# Nori — Roadmap (Design Draft)

**ยังไม่มี Runtime/UI/Plugin ที่ Implement แล้ว**; เป็นลำดับงานสำหรับวางแผนและยืนยันขอบเขตในอนาคต

## M0 — Preparation
- [x] ตั้งชื่อ Nori
- [x] สร้างโครง Repository และเก็บวิสัยทัศน์
- [x] ระบุรูปแบบ Browser-first + API-first, SessionGroup-only, Global/Group Memory
- [x] ระบุ Unified Plugin System สำหรับ Skill/Tool และ progressive discovery
- [ ] ตัดสินใจ Toolchain, Storage, Login, License และขอบเขต milestone เชิง implementation

## M1 — Core API + Browser Chat + SessionGroup
- [ ] Group/Session Registry และ UI ลักษณะ Projects ของ ChatGPT
- [ ] ไม่มี Session standalone; สร้างหลาย Group และเพิ่ม Session ภายใน Group ได้
- [ ] HTTP API และการส่งข้อความตอบแบบ Streaming
- [ ] ข้อมูลบทสนทนา/งานถูกเก็บใน Core และ UI refresh/reconnect แสดงสถานะจริง

## M2 — Understanding & Continuity
- [ ] OngoingUnderstanding Adapter แยก key ต่อ Group
- [ ] Global Memory/Group Understanding และสิทธิ์เข้าถึงที่ไม่ปะปนกัน
- [ ] Durable Task State, Checkpoint, Context Bootstrap/Resume
- [ ] Context handoff, conflict handling, recovery และ idempotency tests

## M3 — Models & Unified Plugin Capabilities
- [ ] Model Adapter และ capability discovery; เปลี่ยนโมเดลภายในกรอบงานได้
- [ ] Unified Plugin Registry: Skill Only / Tool Only / Skill+Tools
- [ ] Progressive discovery: description → skill.md → references / selected tools
- [ ] Plugin installation, enable/disable, permission scopes ราย Group
- [ ] Tool adapters เช่น MCP/LConnect พร้อม audit/log/evidence

## M4 — Autonomous Research (Future)
- [ ] Planning/evaluation/evidence management
- [ ] Human approval ของโครงการใหม่และ resource limits (ROAS)
- [ ] Sandbox/real-world execution permission gates

## Quality Gates

- Tests แยกกรณี restart/context full/model switch/plugin conflicts/permission denied
- คู่มือภาษาไทย, API contract และการจัดการข้อผิดพลาดชัดเจน
- Portable/relocatable สำหรับส่วนที่ทำได้; รายงานข้อจำกัดของบริการและการติดตั้งระดับ OS
- หลีกเลี่ยงการดัดแปลง framework สำเร็จรูปเป็น Core; ใช้ libraries ที่จำเป็นได้
- ทุก Milestone ต้องมีหลักฐานการทำงานจริงก่อนถือว่าเสร็จ
