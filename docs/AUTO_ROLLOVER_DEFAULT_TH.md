# Nori v0.23.0 — Automatic Safe Rollover เป็นค่าเริ่มต้น

> **หมายเหตุสถาปัตยกรรม v0.23:** Auto Rollover เป็นกฎของ SessionGroup ใน `workspace.json` และจะไม่ปิดใช้งานทั้งกลุ่มเมื่อส่งต่อสำเร็จ การปิด/เปิดในหน้า Context มีผลกับทุก Session ของกลุ่ม ดู [SessionGroup Workspace](SESSIONGROUP_WORKSPACE_TH.md)

## หลักการ
Nori ต้องลดขั้นตอนที่ผู้ใช้ต้องกดซ้ำ เมื่อสามารถทำงานอัตโนมัติอย่างตรวจสอบได้โดยไม่เพิ่มความเสี่ยงต่อการใช้ Tool หรือ Durable Task โดยไม่จำเป็นต้องเปิดโหมด Auto Rollover เป็นราย Session อีกต่อไป

**ค่าเริ่มต้น = Automatic ON** ทั้ง Session ใหม่ และ Session จาก v0.22 ที่ยังไม่เคยเปลี่ยนการตั้งค่า (revision 0). หากผู้ใช้ **เคยเลือก OFF ด้วยตัวเอง** การตั้งค่า OFF จะคงอยู่ ไม่เปิดทับเมื่ออัปเกรด

## Nori ทำอะไรให้อัตโนมัติ
หลังคำตอบ Chat เสร็จสมบูรณ์ Nori ตรวจวัดจำนวน **Prompt Tokens ที่ Ollama รายงานจริง** สำหรับโมเดลที่กำลังใช้งาน แล้วถาม Ollama ว่า Context ที่โหลดอยู่ในขณะนั้นมีขนาดเท่าไรผ่าน `/api/ps` ซึ่งคืน `context_length`. เมื่อถึง 85% และปลอดภัยตามทุกเงื่อนไข จะให้โมเดลทำสรุปพร้อม Message IDs ต้นทาง (ไม่ใช้ Tools) บันทึกลง OngoingUnderstanding และอ่านกลับเพื่อตรวจ Revision กับ checksum แล้วสร้าง **Session ใหม่ที่ว่าง** และให้หน้าเว็บเปิด Session ใหม่นั้นให้เอง

ผู้ใช้ไม่ต้องกำหนด Context Window เองล่วงหน้า หาก Ollama รายงานขนาด Context จริงได้. ถ้า Ollama ไม่รายงานและผู้ใช้กำหนด Context Window เอง Nori ใช้ค่าที่ร้องขอเป็นตัวเทียบพร้อมระบุว่าไม่ใช่ค่าที่วัดจาก Runtime; แต่จะไม่เดาขนาด Context จาก Model Card / UTF-8 / ค่าเริ่มต้นสมมุติ

## ตรวจสอบความปลอดภัยก่อนย้ายหลังคำตอบเสร็จ
- Session/Group ต้อง idle, Chat Turn ล่าสุดสำเร็จและมี Checkpoint+Assistant Message ID ตรงกัน
- **ไม่มี Durable Task ใน SessionGroup** และไม่มี Task ที่แนบกับ Session (รวม Task ที่จบแล้วเพื่อความระมัดระวัง)
- **ไม่มีประวัติ Agent Tool Activity ใน Session** (รวม Tool ที่เสนอ/ถูกปฏิเสธ/สำเร็จ/ผิดพลาด). การเปิด **Agent Tools** ใน UI อย่างเดียวไม่ได้หมายความว่าเคยใช้ Tool; ไม่บังคับปิดความสามารถ Tool เพื่อเปิด Auto
- ข้อมูล Source ครบถ้วน: ใน 24 ข้อความล่าสุดต้องมีข้อความผู้ใช้สมบูรณ์อย่างน้อย 2 ข้อความ และไม่ต้องตัดข้อความยาวเพื่อส่งให้โมเดล
- Prompt Usage จริงต้องเป็นของโมเดลและรอบคำตอบล่าสุดใน Session และถึงเกณฑ์ 85%
- คง Session เดิมเมื่อบันทึก OngoingUnderstanding ไม่สำเร็จ หรือเมื่อ Session, เป้าหมาย, การตั้งค่า, ข้อความ หรือสถานะ Task เปลี่ยนระหว่างเตรียมส่งต่อ
- ตัวสรุป AI ต้องคืน JSON พร้อม Message IDs ที่ตรงกับข้อความต้นทางจริง และต้องมี User Message อย่างน้อยหนึ่งรายการ
- Summary ที่อาจมี Email/Access Token/เลขระบุส่วนบุคคลจะถูกคัดกรองเบื้องต้น (**ไม่ใช่ระบบ DLP สมบูรณ์**)

## การส่งต่อในรอบงานที่ผูก Task

รอบงานที่ยังขอเรียก Tools ต่อมีเงื่อนไขต่างจากการส่งต่อหลังจบคำตอบ Core ใช้ค่า Prompt Tokens ล่าสุดที่ Ollama รายงาน และตรวจว่ารอบเดิมมีผล Tool ที่ลงหลักฐานใน Task ledger แล้วครบ เมื่อผ่านเงื่อนไข จะยืนยัน Revision ของ OngoingUnderstanding ก่อนย้าย Run เดิมไป Session ใหม่และให้โมเดลสร้างการกระทำถัดไปจากคำสั่งเดิม สิทธิ์ Ask และ Allow ยังใช้กับ Tool ใหม่ตามปกติ การย้ายเกิดได้หนึ่งครั้งต่อรอบ Chat ดูรายละเอียดใน [SessionGroup Workspace](SESSIONGROUP_WORKSPACE_TH.md)

## การควบคุมของผู้ใช้
เข้า **Workspace → Context** แล้วดูสถานะ **Automatic Safe Rollover: ON (default)**. สามารถกด **Disable Automatic Rollover** เพื่อปิดสำหรับกลุ่มได้ทันที และกด **Enable Automatic Rollover** เพื่อเปิดใหม่ภายหลัง โดยไม่ต้องอนุมัติทีละรอบหรือกำหนดค่า Context ล่วงหน้า

หากปิดระหว่าง AI กำลังสร้าง Summary, ระบบตรวจ revision อีกครั้งและปฏิเสธการสร้าง Session. เมื่อ Auto สำเร็จ Session ใหม่จะใช้การตั้งค่าของกลุ่ม การเปิดอ่าน Session ต้นทางจะไม่สั่งส่งต่อรอบเดิมซ้ำ

ค่า Settings ปกติของ Tools/Thinking/Model/Context Window ไม่เปลี่ยนจากการส่งต่ออัตโนมัติ

## ข้อจำกัดที่ตั้งใจคงไว้
Automatic Rollover **ไม่ใช่การอนุญาตให้ AI ทำงานหรือใช้ Tool เอง**. ไม่เรียก Tool ซ้ำ, ไม่อนุมัติ/จัดการ Durable Task โดยพลการ, ไม่เปลี่ยน Plugin Permissions, ไม่ย้าย EpiWeave Knowledge อัตโนมัติ. Session ใหม่ไม่คัดลอกข้อความ/คำสั่ง Tool เก่า แต่ใช้ Source-bound Summary ที่ยังไม่ยืนยันข้อเท็จจริง

ระบบไม่กู้ SessionGroup ที่ผู้ใช้ลบแล้ว และไม่เปิดอ่านประวัติ ChatGPT จากภายนอก. การสร้าง Summary ไม่ได้แก้ไข Global/Group Profile Memory หรือ OngoingUnderstanding. Automatic Profile Memory ที่เรียนรู้จาก Nori Chat ใหม่ยังทำงานอิสระตามเดิม

ถ้า Chat เสร็จแต่ไม่ผ่านเงื่อนไข (Task/Tool History/Context ไม่แน่ชัด/ไม่มี Prompt Usage/ข้อความไม่พอ) ให้ใช้ Session เดิมต่อ. Nori จะไม่เดาหรือย้ายโดยพลการ. เมื่อมีเหตุให้ต้องตรวจด้วยมนุษย์ สามารถใช้ Safe Rollover แบบตรวจทาน (v0.21) ได้เหมือนเดิม

## API
- `GET /api/groups/{gid}/sessions/{sid}/auto-rollover` → settings, status, eligibility
- `PUT .../auto-rollover` → เปิด/ปิดด้วย enabled และ expectedRevision; ไม่มีการเปิดใช้งานด้วยสิทธิ์ใหม่หรืออนุญาตใช้ Tool
- สถานะ `checking` ระหว่างตรวจ Runtime, `running` ระหว่างสรุป, `completed` เมื่อสร้าง Successor, `failed/skipped` เมื่อไม่สำเร็จ, `interrupted` หลัง Core กลับมาเมื่อมีงานค้างจาก PID เก่า
- ยังคง API Manual `/rollover/preview`, `/rollover/commit`, และ Handoff เดิม
- การประเมิน Context จาก bytes ที่หน้า Context ยังเป็น **ค่าประมาณ** และ **ไม่ใช่ Trigger อัตโนมัติ**

## การทดสอบ
- `node --test tests/*.test.js`
- `node tests/live-auto-rollover-ui-smoke.js`
- `node tests/live-safe-rollover-ui-smoke.js`
- `node tests/live-context-handoff-ui-smoke.js`
- `node tests/live-auto-rollover-ollama-smoke.js qwen3.5:4b`
- `powershell -ExecutionPolicy Bypass -File scripts/Test-Portable-Relocation.ps1`

การทดสอบใช้ Data จำลองในโฟลเดอร์แยก ไม่ใส่ข้อมูลจริงของผู้ใช้ใน Portable ZIP. การทดสอบกับ Ollama จริงใช้จำนวน Prompt Tokens **จำลองเพื่อกระตุ้นเกณฑ์** แต่เรียก `/api/ps` จริงและให้โมเดลสร้าง Summary จริง (ไม่อ้างว่าเคยเกิด Context เต็มตามธรรมชาติในข้อมูลจริง)