# Nori — Plugin Permission ระดับ SessionGroup (v0.23)

## หลักการสำคัญ

**Allow / Ask เป็นสิทธิ์ของ SessionGroup ไม่ใช่ของ Session** และไม่ต้องตั้งค่าใหม่เมื่อสร้าง Session หรือเปลี่ยน Session ภายในกลุ่ม รวมถึง Session ใหม่ที่สร้างจาก Safe Rollover / Automatic Rollover

Nori จัดเก็บการตั้งค่าไว้ในไฟล์ `Data/SessionGroups/{groupId}/plugins.json` และ Tool Broker ตรวจสอบด้วย `groupId` ทุกครั้งที่เตรียมหรือเรียก Tool. ไม่มีการคัดลอกสิทธิ์ไปสู่ SessionGroup อื่นโดยอัตโนมัติ

## ค่าเริ่มต้นตั้งแต่ v0.25.3

- **OngoingUnderstanding:** Enabled + Allow All โดยเริ่มต้น เพื่อบันทึกความจำ/Checkpoint ภายใน SessionGroup ได้โดยไม่ต้องอนุมัติทุกครั้ง
- **EpiWeave:** Enabled + Allow All โดยเริ่มต้น รวมถึงการเขียนความรู้ลงคลังกลางที่เปิดให้ทุก SessionGroup ที่เปิดใช้ EpiWeave ค้นคืนได้; ไม่คัดลอกความจำของ Group ทั้งหมดไปเผยแพร่อัตโนมัติ
- **LocalComputer, CreativeApps และ WebAccess:** คงสิทธิ์เริ่มต้นเดิม ไม่เปิด Tool ที่มีผลต่อเครื่องหรือเว็บไซต์อัตโนมัติ
- ค่า Ask หรือ Disabled ที่ผู้ใช้เคยบันทึกไว้มีผลเหนือค่าเริ่มต้น ข้อมูลเก่าที่ไม่มีค่าจะใช้ Default ตอนอ่านโดยไม่เขียนทับ Revision
- สำหรับ EpiWeave Import จากหน้าจอ ผู้ใช้ยังต้องเลือก Claims ที่จะนำเข้า; หาก Group เป็น Allow All จะไม่ต้องติ๊กยืนยันการแชร์กลางซ้ำ แต่โหมด Ask ยังต้องยืนยัน

## วิธีตั้งค่า

1. เลือก SessionGroup ที่ต้องการจากแถบซ้าย
2. เปิด **SessionGroup Details → Plugin Permissions · SessionGroup** หรือกด **Plugins**
3. ด้านบนจะมีส่วน **SessionGroup · Tool Permission** แสดงชื่อกลุ่มที่กำลังตั้งค่า พร้อมรายการ LocalComputer, OngoingUnderstanding, CreativeApps, WebAccess, EpiWeave (เฉพาะ Plugin ที่ติดตั้งจริง)
4. สำหรับแต่ละ Plugin เลือก **Ask Before Use** หรือ **Allow for this SessionGroup**. การเลือก Allow ครั้งแรกมีหน้าต่างยืนยันความเสี่ยง
5. เมื่อเปลี่ยนเป็น Allow แล้ว ทุก Session ในกลุ่มเดียวกันใช้สิทธิ์ทันที แม้ภายหลังสร้าง Session ใหม่ ไม่ต้องคลิกอนุญาตซ้ำใน Session ใหม่

**Allow ≠ Enable.** ถ้า Plugin ยัง Disabled จะไม่มีสิทธิ์เรียก Tool แม้ตั้ง Allow ไว้; ต้อง Enable Plugin ตามเดิม. การอ่านข้อมูล Skill/Metadata ไม่ใช่สิทธิ์ให้เรียก Tool

## ความปลอดภัย

- Allow หมายถึงอนุญาต Tool ของ Plugin ที่เปิดอยู่ในกลุ่มนั้นตามขอบเขต Permission โดยไม่ต้องถามซ้ำต่อ Tool Call ในส่วนที่ระบบถือว่า Allow เพียงพอ. คำสั่งที่มีความเสี่ยงจึงอาจเกิดขึ้นจริงได้; อย่าเลือก Allow หากไม่ต้องการให้ AI เรียกใช้งานโดยไม่ขออนุญาต
- Ask หมายถึงให้ขออนุญาตเมื่อจำเป็นตามนโยบาย Tool ของ Plugin
- การเปลี่ยนสิทธิ์จะเพิ่ม Revision ของกลุ่ม; คำขอ Tool ที่ Prepare ไว้ก่อนหน้าและ Revision ไม่ตรงจะใช้ต่อไม่ได้ ต้อง Prepare ใหม่
- การตั้งค่าภายในกลุ่ม A ไม่เปลี่ยนสิทธิ์ของกลุ่ม B
- Durable Task / Tool Action ยังมีการเก็บหลักฐานและสถานะของตัวเอง. **Automatic Safe Rollover จะไม่สั่ง Tool เดิมซ้ำ** และไม่เปลี่ยน Plugin Permission ระหว่างส่งต่อ
- ไม่จำเป็นต้องเพิ่ม Permission ลง Session JSON และไม่มี Permission Override ราย Session ใน Nori

## การทดสอบ

`node --test tests/group-permissions.test.js` ยืนยัน LocalComputer Allow ข้าม Session เดิมสองอันและ Session ใหม่จาก Handoff รวมถึงแยกกลุ่ม, สิทธิ์หลังเปิด Store ใหม่ และการป้องกัน Ticket/Revision เก่า

`node tests/live-group-plugin-permissions-ui-smoke.js` ใช้ Chromium จริงตั้ง Allow ให้ทั้งห้า Plugin ใน Group A, เปลี่ยน Session, ตรวจ Group B ยังคง Ask ทั้งห้า, ใช้ทางเข้าจาก Group Details และตรวจ Mobile UI

ยังคงใช้ HTTPS/Browser/network sandbox policy และ Plugin-specific safeguards ที่กำหนดไว้แยกจากโหมด Allow
