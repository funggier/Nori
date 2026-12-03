# Nori v0.17.0 — Memory Evidence, Provenance & Human Review

## วัตถุประสงค์
เพิ่ม **รายการความเข้าใจแยกชิ้น (Memory Evidence)** ภายใน Global Memory และ SessionGroup Memory
โดยไม่ลบ ไม่แปลง และไม่เขียนทับข้อมูลข้อความเดิมใน Preferences / Notes / Observations / Inferences ของ v0.16

Memory คือแบบจำลองความเข้าใจที่ *แก้ไขได้และอาจผิด* ไม่ใช่ฐานข้อเท็จจริงที่พิสูจน์แล้ว ไม่ใช่เครื่องมือสั่ง Task และไม่ใช่ Policy

## โครงสร้างรายการ
- **explicit**: ผู้ใช้ระบุโดยตรง *ตามที่ผู้บันทึกอ้าง* ยังไม่ใช่ข้อเท็จจริงที่พิสูจน์แล้ว
- **observed**: ข้อสังเกตที่ผู้บันทึกอ้างอิงจากแหล่งที่ให้ไว้
- **inferred**: ข้ออนุมานชั่วคราว พร้อม confidence 0–1 หรือ null
- **sourceRef**: ข้อความอ้างอิงที่ผู้ใช้งาน/ผู้ดูแลกรอกเอง — ระบบยังไม่ได้ตรวจแหล่งอ้างอิงภายนอก
- **observedAt**: เวลาที่บันทึกการสังเกต (ISO 8601)
- **status**: pending, active, disputed, rejected
- **reviewedAt**: เวลาที่ผู้ใช้กด Review ไม่ได้แปลว่าแหล่งอ้างอิงได้รับการพิสูจน์ทางวิทยาศาสตร์
- **id / originGroupId / originEntryId**: ID รายการ และ provenance เมื่อคัดลอกจาก Group ไป Global

รายการใหม่ทุกชิ้นเริ่มเป็น **pending** จึงไม่เข้าร่วม System Prompt และไม่แสดงเป็นความรู้ที่ใช้ได้จนผู้ใช้กด Review → active

รายการ disputed/rejected/pending ไม่เข้าสู่บริบทให้ Agent ใช้ และรายการ inferred ที่ active ยังคงเป็นสมมติฐาน ไม่ถูกเปลี่ยนเป็นข้อเท็จจริงโดยอัตโนมัติ

## ใช้งานหน้าเว็บ
1. เปิด **Global Memory** หรือ **Group Memory** → **Evidence & Review**
2. กรอกชนิด รายละเอียด สิ่งที่อ้างอิงหรือผู้ที่ยืนยัน และค่าความมั่นใจหากเป็น inferred
3. กด **Add as Pending** แล้วเปิด Evidence & Review อีกครั้ง
4. ตรวจทานรายการ แล้วเลือก **Review: use as context**, **Mark disputed** หรือ **Reject**
5. เฉพาะรายการ Group ที่ active จึงมีปุ่ม **Copy to Global for independent review** ต้องยืนยัน Global Sharing ก่อนคัดลอก
6. รายการที่คัดลอกจะอยู่ใน Global โดย **pending อีกครั้ง** จนผู้ใช้ตรวจทานแบบ Global ด้วยตนเอง

คำเตือน: รายการ Global ที่ active สามารถเป็นบริบทของงานจากทุก SessionGroup ได้ จึงไม่ควรส่งข้อมูลลับ ข้อมูลที่ไม่มีสิทธิ์เผยแพร่ หรือข้อมูลที่คาดเดาจาก Group ขึ้น Global

## ความเข้ากันได้
- คงพาธ Global: `Data/Global/memory.json`
- คงพาธ Group: `Data/SessionGroups/{id}/profile-memory.json`
- Memory เก่าที่มี SHA256 seal จาก v0.16 ยังอ่าน/ตรวจสอบ checksum เดิมได้ โดยไม่มีการแก้ข้อมูลบนการอ่าน
- รายการใหม่อยู่ใน `entries` เฉพาะเมื่อเริ่มมีการเพิ่ม Evidence และถูกบันทึกใน revision checksum/historical snapshot
- ค่า Retention 0–50 เป็นจำนวน *revision ก่อนหน้า*; ไม่กระทบ Revision ของ OngoingUnderstanding หรือ EpiWeave
- การลบ Group ไม่ทำให้สำเนา Global ที่ได้รับอนุมัติคัดลอกแล้วถูกลบ แต่ Group ต้นทางอาจไม่มีให้เปิดดูภายหลัง

## API
- `POST /api/memory/global/evidence` และ `POST /api/groups/{gid}/memory/evidence`
  - body: `{expectedRevision,kind,text,sourceRef,confidence?}`
- `POST .../evidence/review`: `{expectedRevision,id,status}`, status = active/disputed/rejected
- `POST /api/groups/{gid}/memory/evidence/promote`:
  `{id,expectedGroupRevision,expectedGlobalRevision,acknowledgeGlobalSharing:true}`

Core ตรวจ Group และ Global Revision ก่อนเขียน, ป้องกัน duplicate promotion, ใช้ approved Global sharing acknowledgment และไม่เปลี่ยนสถานะรายการ Group เมื่อคัดลอก ข้อมูลใน Agent Context จำกัด 8 รายการล่าสุดที่ active ต่อ scope เพื่อคุมงบ Context

## ข้อจำกัดที่ยังไม่ได้ทำ
- ไม่มีการสกัด Memory อัตโนมัติจาก Chat, Tool หรือ EpiWeave
- SourceRef ผู้กรอกให้ไม่ใช่ verified provenance, ไม่มีการตรวจสอบแหล่งอ้างอิงเชิงข้อเท็จจริง
- ยังไม่มี algorithm ตรวจความขัดแย้งของรายการหรือ semantic duplicate
- ยังไม่มีระบบให้ Agent อัปเดต/เสนอ Memory รายการใหม่โดยตรง
- ยังไม่มี server-side user authentication แยกรายบุคคล: API ยังคง local-only ตาม Core เดิม; การกด Review เป็นการอนุมัติของ operator บนเครื่อง

## ทดสอบ
- `node --test tests/*.test.js`
- `node tests/live-memory-evidence-ui-smoke.js` (Chromium จริง)
- Portable relocation test จาก ZIP ที่รวม Runtime, dependencies และ docs

ห้ามตีความ reviewed/active ว่าเป็น verified truth และห้ามยกระดับข้อมูลสู่ Global อัตโนมัติ
