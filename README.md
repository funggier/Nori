# Nori

**Nori** คือโครงการสร้าง AI Agent แบบ **Model-Agnostic** ที่ควบคุม Agent Core ได้เอง โดยไม่ดัดแปลง Agent Framework ขนาดใหญ่เป็นฐาน ชื่อโปรแกรมตั้งใจให้เรียบง่ายและไม่ผูกกับหน้าที่เฉพาะ

> **สถานะปัจจุบัน: ออกแบบสถาปัตยกรรมและเตรียม Repository — ยังไม่มี Nori Agent Runtime หรือ Web UI ที่ใช้งานได้**

## ทิศทางหลัก

- **SessionGroup-first:** ทุก Session อยู่ใน SessionGroup และงานสามารถส่งต่อข้าม Session/Context ได้
- **API-first, Browser-first:** Core จัดการงานและสถานะผ่าน API; Web UI แบบ ChatGPT เป็น Client ตัวแรก แต่ไม่มีแชทที่อยู่นอก SessionGroup
- **Model-agnostic:** โมเดลเป็น Adapter ที่สับเปลี่ยนได้; สถานะถาวรเป็นของระบบ ไม่ใช่ Context โมเดล
- **OngoingUnderstanding per Group:** ความเข้าใจระยะยาวของแต่ละกลุ่มไม่ปะปนกัน; มี Global Memory ที่แยกสำหรับความชอบของผู้ใช้
- **Unified Plugin System:** Skill และ Tool เป็นความสามารถใน Plugin เดียวกัน — Skill Only, Tool Only หรือ Skill + Tools
- **Progressive discovery:** ค้นคำอธิบายก่อน อ่าน `skill.md` ของ Plugin ที่เกี่ยวข้อง แล้วจึงโหลด workflow/reference/tool ที่จำเป็นจริง
- **Modular / Portable / Relocatable:** เริ่มจาก Core ที่จำเป็น แยกโมดูลและข้อมูลอย่างเหมาะสม โดยแจ้งข้อจำกัดของเครื่องมือหรือบริการภายนอกเมื่อย้ายเครื่อง
- **Human-governed autonomy:** งานใหม่หรือการใช้ทรัพยากรนอกขอบเขตเดิมต้องขออนุญาต

## การใช้งานที่วางแผนไว้

ผู้ใช้เปิด Browser เลือก **SessionGroup** จากแถบด้านข้าง แล้วเลือกหรือเพิ่ม **Session** ภายในกลุ่มนั้น แต่ละกลุ่มมีเป้าหมาย Understanding, Task/Checkpoint และสิทธิ์ใช้ Plugin ของตัวเอง เมื่อต้องเริ่ม Session ใหม่ จะเรียกคืนข้อมูลจำเป็นจาก Group/Global Memory และ Task State เพื่อดำเนินงานต่อ โดยไม่ต้องโหลดประวัติทั้งหมด

**OngoingUnderstanding ไม่ใช่ Execution State:** ความเข้าใจที่สังเคราะห์แล้วต้องทำงานร่วมกับ Durable Task Ledger / Checkpoint เพื่อป้องกันงานซ้ำและตรวจสถานะจริงก่อนทำต่อ

## เอกสาร

- [วิสัยทัศน์และหลักการ](docs/VISION_TH.md)
- [SessionGroup Architecture](docs/SESSION_GROUP_ARCHITECTURE_TH.md)
- [Unified Plugin System / Skill & Tool](docs/PLUGIN_SYSTEM_ARCHITECTURE_TH.md)
- [Browser UI & API-first Architecture](docs/WEB_UI_API_ARCHITECTURE_TH.md)
- [Roadmap](docs/ROADMAP_TH.md)
- [Decision Log](docs/DECISIONS_TH.md)

## Milestone เริ่มต้น

1. สร้าง Core API พร้อม Web Chat, SessionGroup/Session และข้อมูลถาวร
2. เชื่อม OngoingUnderstanding ต่อกลุ่มและ Global Memory; ทำ Checkpoint/Resume ข้าม Session
3. เพิ่ม Model Adapter และ Unified Plugin Registry สำหรับ Skill/Tools
4. ทดสอบการสลับโมเดล เครื่องมือ และการกู้คืนสถานะจริงภายใต้สิทธิ์ที่กำหนด

ยังไม่เริ่มพัฒนา Runtime/GUI/Plugins จริง ยังไม่ได้เลือกภาษาโปรแกรม, Framework, Database หรือ License ไม่มีคำสั่งติดตั้งหรือ Release
