# Nori

**Nori** is a planned, model-agnostic AI Agent project. The name is intentionally independent of any specific feature, AI model, or runtime.

> **Status: Project scaffold / design stage.** No executable Agent has been implemented yet.

## เป้าหมาย

สร้าง Agent Core ที่ควบคุมได้เอง และเริ่มจากความสามารถจำเป็นที่สุด: **Session Group และความต่อเนื่องของงานข้าม Session** แม้ Context เต็มหรือเปลี่ยนโมเดล ก็สามารถเตรียมบริบทใหม่จากสถานะถาวรแล้วทำงานต่อได้โดยไม่ต้องเล่าโจทย์ใหม่ทั้งหมด

หลักการ:
- **Model-agnostic:** โมเดลคือส่วนประกอบที่เปลี่ยนได้ ไม่ใช่เจ้าของสถานะถาวร
- **Minimal core, modular growth:** เริ่มจากแกนหลักเล็ก ๆ แต่กำหนดขอบเขตและจุดเชื่อมต่อให้ขยายได้
- **OngoingUnderstanding integration:** ใช้ความเข้าใจที่สังเคราะห์ไว้ร่วมกับสถานะงานที่คงทน ไม่ใช้เป็นที่เก็บ Execution State ทั้งหมด
- **Portable / relocatable by design:** ตั้งเป้าให้ย้ายโฟลเดอร์ได้ พร้อมใช้เส้นทางสัมพัทธ์สำหรับไฟล์ที่โปรแกรมควบคุมได้; บริการภายนอกและตัวเชื่อมต่อต้องกำหนดค่าได้
- **Human-governed autonomy:** การดำเนินงานใหม่และการใช้ทรัพยากรนอกกรอบเดิมต้องได้รับอนุญาต
- **Evidence before claims:** ตรวจสอบสถานะไฟล์/Repository/เครื่องมือจริงก่อนสรุปว่าทำงานสำเร็จ

## ขอบเขตแรก (Milestone 1)

1. สร้าง Session Group และผูก Session เข้ากับกลุ่ม
2. เก็บ Goal, Task, Checkpoint และสถานะงานถาวร
3. อ่านและสังเคราะห์ความเข้าใจผ่าน OngoingUnderstanding
4. เปิด Session ใหม่แล้ว Restore ข้อมูลที่จำเป็นเพื่องานต่อ
5. ตรวจสอบผลจริง ป้องกันทำงานซ้ำ และทดสอบเปลี่ยน Model Adapter

สิ่งที่ **ยังไม่เริ่มทำ**: Agent Runtime เต็มรูปแบบ, ระบบวิจัยอัตโนมัติ, ROAS, ระบบเครื่องมือที่ลงมือทำจริง, UI, API และการ Release

## เอกสาร

- [Vision & Principles](docs/VISION_TH.md)
- [Session Group Architecture](docs/SESSION_GROUP_ARCHITECTURE_TH.md)
- [Roadmap](docs/ROADMAP_TH.md)
- [Decision Log](docs/DECISIONS_TH.md)

## สถานะการตัดสินใจ

ภาษาโปรแกรม, Runtime, UI, License และ Repository visibility ยังไม่ได้เป็นข้อกำหนดด้านเทคนิคของ Nori ณ ตอนร่างแนวคิด (visibility เป็นสถานะการเผยแพร่ ไม่ใช่ความสามารถของโปรแกรม)

โปรเจกต์นี้เป็นโครงเตรียมงาน ยังไม่มีคำสั่งติดตั้งหรือรันระบบ
