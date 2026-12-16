# Nori v0.37.0 — Execution Round & Understanding Awareness

- Execution Round แยกจาก Session: งานที่ใช้ Tools สามารถเริ่มรอบ Context ใหม่ภายใน Session เดิม โดยรักษา Chat Ticket, คำขอเดิม, checkpoint และหลักฐานการดำเนินงาน
- เพิ่ม internal tool nori_continue_execution สำหรับให้โมเดลส่งต่อ progress/next step และดำเนินงานต่อโดยไม่ต้องรอผู้ใช้พิมพ์ "ทำต่อ" เมื่อมีเงื่อนไขปลอดภัย
- แสดง Context Usage ระหว่างทำงาน และ Understanding Usage ที่ใช้ในรอบปัจจุบัน แยกกันในหน้า Chat; ปรับ Context เป็นค่าจริงที่ Provider รายงานเมื่อมี และแสดงค่าประมาณอย่างชัดเจน
- เพิ่ม Fresh-round headroom และแยกการพักเพราะพื้นที่ prompt ฐานไม่เพียงพอจากความกดดันของ Context รอบปัจจุบัน
- รักษาการป้องกันการทำงานซ้ำ คำสั่ง Stop ขอบเขตสิทธิ์ และการกู้คืนจาก checkpoint; ไม่เปลี่ยน Session โดยอัตโนมัติหลังจบ Chat ใน Understanding Core
- Portable Windows x64: ไม่ต้องเพิ่ม Config ใหม่ การเลือกปิด Auto Continuation ของ Workspace เดิมยังมีผล

ข้อจำกัด: ต่อรอบที่จุดปลอดภัยของ tool loop เมื่อทราบ Context Window และหลักฐานเพียงพอ; ค่าประมาณไม่ใช่ tokenizer จริง ไม่สามารถนับ image tokens ได้ครบ; ถ้า fresh prompt ไม่พอจะแจ้งเหตุแทนการลบความเข้าใจที่จำเป็น ไม่รับประกันว่าโมเดลทุกตัวจะตัดสินใจว่าทำงานเสร็จได้ถูกต้อง

[คู่มือ Execution Round และ Context Usage](EXECUTION_ROUNDS_TH.md) · [แผนงาน](EXECUTION_ROUNDS_PLAN.md)
