# Nori — สิทธิ์ Plugin ระดับ SessionGroup (v0.25.7)

## หลักการสำคัญ

**Allow / Ask เป็นสิทธิ์ของ SessionGroup ไม่ใช่ของ Session** และไม่ต้องตั้งค่าใหม่เมื่อสร้าง Session หรือเปลี่ยน Session ภายในกลุ่ม รวมถึง Session ใหม่ที่สร้างจาก Safe Rollover / Automatic Rollover

Nori จัดเก็บการตั้งค่าไว้ในไฟล์ `Data/SessionGroups/{groupId}/plugins.json` และ Tool Broker ตรวจสอบด้วย `groupId` ทุกครั้งที่เตรียมหรือเรียก Tool. ไม่มีการคัดลอกสิทธิ์ไปสู่ SessionGroup อื่นโดยอัตโนมัติ

## ค่าเริ่มต้นตั้งแต่ v0.25.3

- **OngoingUnderstanding:** Enabled + Allow All โดยเริ่มต้น เพื่อบันทึกความจำ/Checkpoint ภายใน SessionGroup ได้โดยไม่ต้องอนุมัติทุกครั้ง
- **EpiWeave:** Enabled + Allow All โดยเริ่มต้น รวมถึงการเขียนความรู้ลงคลังกลางที่เปิดให้ทุก SessionGroup ที่เปิดใช้ EpiWeave ค้นคืนได้; ไม่คัดลอกความจำของ Group ทั้งหมดไปเผยแพร่อัตโนมัติ
- **LocalComputer, CreativeApps และ WebAccess:** ปกติคงเป็น Disabled/Ask เริ่มต้น; เมื่อเจ้าของเครื่องตั้ง `NORI_TRUSTED_AGENT=1` ก่อนเปิด Nori จะเริ่ม Enabled + Allow All ใน SessionGroup ใหม่และกลุ่มเก่าที่ยังไม่มีค่าตรงนี้. การตั้งค่า off/ask ที่บันทึกจริงมีสิทธิ์เหนือ Default เสมอ
- ค่า Ask หรือ Disabled ที่ผู้ใช้เคยบันทึกไว้มีผลเหนือค่าเริ่มต้น ข้อมูลเก่าที่ไม่มีค่าจะใช้ Default ตอนอ่านโดยไม่เขียนทับ Revision
- สำหรับ EpiWeave Import จากหน้าจอ ผู้ใช้ยังต้องเลือก Claims ที่จะนำเข้า; หาก Group เป็น Allow All จะไม่ต้องติ๊กยืนยันการแชร์กลางซ้ำ แต่โหมด Ask ยังต้องยืนยัน

## วิธีตั้งค่า

1. เลือก SessionGroup ที่ต้องการจากแถบซ้าย
2. เปิด **SessionGroup Details → Plugin Permissions · SessionGroup** หรือกด **Plugins**
3. ส่วน **SessionGroup · สถานะและสิทธิ์ Plugin** จะแสดง Plugin ที่ติดตั้งและชื่อกลุ่มที่กำลังแก้ไข
4. สำหรับ **WebAccess** และ **LocalComputer** เลือกโหมดจากรายการเดียว

   | โหมด | ผลที่บันทึกใน Workspace |
   |---|---|
   | **ปิดใช้งาน** | ปิด Plugin และระงับการเรียกเครื่องมือของ Plugin |
   | **เปิดใช้งาน · Ask Before Use** | เปิด Plugin และขออนุญาตสำหรับเครื่องมือที่ต้องยืนยัน |
   | **เปิดใช้งาน · Allow All** | เปิด Plugin และใช้สิทธิ์ Allow All หลังยืนยันในหน้าต่างยืนยัน |

5. สำหรับ Plugin อื่น ให้เลือกสิทธิ์และเปิดใช้งานจากตัวควบคุมของ Plugin นั้น
6. ค่าที่บันทึกใช้ทันทีในทุก Session ของ Workspace เดียวกัน และแสดงอีกครั้งเมื่อโหลดหน้าใหม่

เมื่ออัปเดตจากรุ่นก่อน Plugin ที่ปิดอยู่จะแสดง **ปิดใช้งาน** แม้เคยมีค่า Allow ที่บันทึกไว้ เลือกโหมดเปิดใช้งานจาก UI เมื่อต้องการใช้เครื่องมือของ Plugin

## ความปลอดภัย

- Allow หมายถึงอนุญาต Tool ของ Plugin ที่เปิดอยู่ในกลุ่มนั้นตามขอบเขต Permission โดยไม่ต้องถามซ้ำต่อ Tool Call ในส่วนที่ระบบถือว่า Allow เพียงพอ. คำสั่งที่มีความเสี่ยงจึงอาจเกิดขึ้นจริงได้; อย่าเลือก Allow หากไม่ต้องการให้ AI เรียกใช้งานโดยไม่ขออนุญาต
- Ask หมายถึงให้ขออนุญาตเมื่อจำเป็นตามนโยบาย Tool ของ Plugin
- การเปลี่ยนสิทธิ์จะเพิ่ม Revision ของกลุ่ม; คำขอ Tool ที่ Prepare ไว้ก่อนหน้าและ Revision ไม่ตรงจะใช้ต่อไม่ได้ ต้อง Prepare ใหม่
- การตั้งค่าภายในกลุ่ม A ไม่เปลี่ยนสิทธิ์ของกลุ่ม B
- Durable Task / Tool Action ยังมีการเก็บหลักฐานและสถานะของตัวเอง. **Automatic Safe Rollover จะไม่สั่ง Tool เดิมซ้ำ** และไม่เปลี่ยน Plugin Permission ระหว่างส่งต่อ
- ไม่จำเป็นต้องเพิ่ม Permission ลง Session JSON และไม่มี Permission Override ราย Session ใน Nori

## การทดสอบ

`node --test tests/group-permissions.test.js` ยืนยัน LocalComputer Allow ข้าม Session เดิมสองอันและ Session ใหม่จาก Handoff รวมถึงแยกกลุ่ม, สิทธิ์หลังเปิด Store ใหม่ และการป้องกัน Ticket/Revision เก่า

`node tests/live-group-plugin-permissions-ui-smoke.js` ใช้ Chromium จริงเปลี่ยนทั้งสามโหมดของ WebAccess และ LocalComputer ตรวจค่าที่ Core ใช้ โหลดหน้าใหม่ สลับ Session และ Workspace รวมถึงกรณียกเลิกการยืนยันและการแก้ไขพร้อมกัน

ยังคงใช้ HTTPS/Browser/network sandbox policy และ Plugin-specific safeguards ที่กำหนดไว้แยกจากโหมด Allow
