# Nori v0.47.15 - Session Group Notifications

**29 ธันวาคม 2026 · Windows x64 Portable**

## เป้าหมาย
จากการทดสอบ Mell Isles ด้วย ChatGPT GPT-6.3-Astra ผ่าน Nori Subagent โควต้า ChatGPT หมดระหว่างสร้างโมเดล ทำให้ Main ต้องตรวจสถานะเอง รุ่นนี้แยกเหตุการณ์ของ Runtime ออกจากข้อความที่โมเดลสร้าง

## การเปลี่ยนแปลง
- Nori Core บันทึกเหตุการณ์ Subagent ในฐานข้อมูล Chat Tickets ของ SessionGroup เดิม; terminal ticket และ notification commit ใน transaction เดียวกัน ใช้ key ของ ticket/attempt/event เพื่อป้องกันซ้ำ และรองรับ recovery หลัง restart
- เหตุการณ์: completed, paused, cancelled, interrupted, failed, tool_outcome_uncertain, provider_quota_exhausted, provider_rate_limited, provider_auth_failed, provider_unavailable, pending_approval, approval_resolved. รักษา provider error code จาก ChatGPT แยกจาก HTTP 429 ทั่วไป
- NoriWorking แสดง Group Notifications ที่คงอยู่เมื่อเปลี่ยน Session หรือ refresh หน้า มี badge และสถานะล่าสุด ตรวจจาก Core โดยไม่ใช้โมเดล
- Main รับข้อมูลสถานะล่าสุดแบบ bounded ในรอบการสร้างคำตอบที่กำลังจะเริ่ม ไม่แทรกข้อความกลาง generation หรือเรียกโมเดลใหม่เพียงเพื่อแจ้งเตือน ไม่ปลอมเป็น user instruction
- GET /api/groups/{groupId}/notifications และ ChatGPT-MCP nori_read_group_notifications อ่านตาม cursor และ limit; Nori Cortex continuity รวมสถานะล่าสุดที่มีจริงโดยไม่เรียกโมเดล
- เมื่อ provider quota/auth รั่วไหลเป็นความผิดพลาดของการสร้างคำตอบ จะไม่เรียกโมเดลเพิ่มเพื่อ consolidation ที่ไม่สามารถทำสำเร็จในขณะนั้น; ข้อมูล checkpoint และผลเครื่องมือเดิมยังอยู่
- ข้อจำกัด: UI ตรวจต่อเนื่องประมาณ 1.8 วินาทีเมื่อหน้าเว็บเปิดอยู่; หากปิดหน้า Core ยังคงบันทึก. External ChatGPT-MCP ต้องเรียกอ่าน/รอด้วยเครื่องมือ เพราะ MCP connector ไม่สามารถปลุกการสนทนา ChatGPT ภายนอกโดยพลการ. การแจ้ง completed ยืนยันสถานะ ticket ไม่ใช่การรับรองคุณภาพผลงาน; ไม่ทำให้ Main เริ่ม generation อัตโนมัติเมื่อ idle.
- ไม่เปลี่ยน permissions, ไม่เปลี่ยน provider, ไม่หลีกเลี่ยงโควต้า, ไม่มี inference สำหรับการแจ้งเตือนหรือการดูข้อมูล และไม่เปลี่ยน release ก่อนหน้า

## Qualification
มี regression ที่ใช้ Chat Ticket จริง, restart, cursor, approval dedup, scoped visibility, HTTP child quota failure, Main model payload, ChatGPT-MCP read and browser UI. ใช้ mock provider เพื่อจำลอง quota โดยไม่ใช้โควต้าผู้ใช้. ผลการตรวจ exact release candidate จะถูกแนบใน Release Notes และ manifest หลัง CI ผ่าน.
