# Nori — แผนงานเบื้องต้น

เอกสารสำหรับกำหนดลำดับงานเท่านั้น **ยังไม่ใช่การยืนยันว่าพัฒนาแล้ว**

## M0 — Project Preparation
- [x] เลือกชื่อ Nori
- [x] สร้างโครง Repository เริ่มต้น และบันทึกทิศทาง
- [ ] ตัดสินใจภาษา Runtime, Storage, UI, License และขอบเขต M1

## M1 — Persistent Session Group
- [ ] Group/Session identity และ durable Task State
- [ ] OngoingUnderstanding Adapter พร้อม revision conflict handling
- [ ] Checkpoint/Context Bootstrap/Continuation
- [ ] จัดการ Context ใกล้เต็มและ handoff (manual fallback)
- [ ] ทดสอบหยุด/เริ่มใหม่และไม่ทำงานซ้ำ

## M2 — Model Abstraction
- [ ] Adapter contract และ capability discovery
- [ ] รองรับการสลับโมเดล/ผู้ให้บริการ
- [ ] ทดสอบความต่อเนื่องของงานหลังเปลี่ยนโมเดล

## M3 — Tool & Modular Capability
- [ ] Tool Adapter (รวม MCP ตามความเหมาะสม)
- [ ] สิทธิ์และ audit ต่อการใช้เครื่องมือ
- [ ] Module lifecycle: เปิด/ปิด/เพิ่ม/ถอดอย่างปลอดภัย

## M4 — Higher Autonomy
- [ ] Planning, evaluation, evidence management
- [ ] Research proposal workflow และ human-governed resource allocation (ROAS)
- [ ] Sandbox/real-world execution gating

## Quality Gates

ทุก milestone ต้องมี automated tests ที่สอดคล้องกับความสามารถ, คู่มือภาษาไทย, แนวทางเก็บ config/data แบบ portable เท่าที่ทำได้, การกู้คืนเมื่อผิดพลาด, และข้อจำกัดที่อธิบายตรงไปตรงมา
