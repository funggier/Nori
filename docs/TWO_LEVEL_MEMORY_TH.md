# Nori v0.16.0 — Memory สองระดับ พร้อม Revision History แบบจำกัดจำนวน

Memory มีหน้าที่เก็บมุมมองที่ Nori มีต่อผู้ใช้ สิ่งต่าง ๆ และสภาพแวดล้อม เช่น ความชอบ สไตล์การสนทนา ข้อสังเกต และข้ออนุมานที่อาจเปลี่ยนได้ ส่วน OngoingUnderstanding รักษา Goal / Status / Decisions / Next Steps ของงาน และ EpiWeave เป็นคลังความรู้ระยะยาวที่ค้นคืนได้

## สองระดับอิสระ
- **Global Memory:** ค่าทั่วไปที่ Nori ใช้ได้ทุก SessionGroup
- **SessionGroup Memory:** มุมมองเฉพาะบริบทของ Group ที่เลือก ค่าของ Group ไม่ถูกคัดลอกขึ้น Global โดยอัตโนมัติ และไม่เขียนทับข้อมูลของกลุ่มอื่น

## การเก็บประวัติ (Retention)
ค่าเริ่มต้นของ Memory **แต่ละระดับ** = เก็บ 5 Revision ก่อนหน้า + Current Revision ซึ่งเก็บเสมอ. ตั้งได้ตั้งแต่ 0–50 Revision ก่อนหน้า โดยแยกค่า Global และแต่ละ Group

ตัวอย่างตั้งย้อนหลัง 5:
- Current Revision 10: เก็บรุ่น 5–9 และ 10
- บันทึก Revision 11: ลบรุ่น 5 จากไฟล์ Memory เหลือ 6–10 และ 11
- ตั้ง 0: ลบประวัติรุ่นก่อนหน้าทั้งหมดโดยเก็บฉบับปัจจุบันไว้
- ลดจาก 5 เป็น 2: สร้าง Revision ใหม่และตัดรุ่นก่อนหน้าที่เกิน 2 ทิ้งทันที

การตัดประวัติเป็นการลบจริงจากไฟล์ JSON ของ Memory และไม่สามารถดู Revision ที่ลบไปได้ผ่าน API อีก หากต้องการสำรองไว้ต้อง Backup ก่อนเปลี่ยนค่า Retention

**OngoingUnderstanding ไม่ใช้ Retention นี้และจะไม่ลบ/ตัด Revision เพียงเพราะ Memory บันทึกครบจำนวน**. SQLite revision history ของ OU ทำงานแยกต่างหากและยังเก็บได้ต่อเนื่องโดยไม่มีการตัดอายุจากค่า Memory. นโยบายการลบ SessionGroup โดยเจตนาแยกจากการตัด Revision History

## การใช้งานหน้าเว็บ
Global: คลิก Global Memory ด้านซ้าย → แก้ไข Preferences / Notes / Observations / Inferences → เลือกจำนวนรุ่นย้อนหลัง → บันทึก หรือกดดูประวัติ

Group: เลือก SessionGroup → คลิก Group Memory ด้านบน (คนละปุ่มกับ Understanding) → ใช้งานเช่นเดียวกับ Global. เมื่อเจอสถานการณ์ที่ค่าของ Group ต่างจาก Global ให้ถือเป็นบริบทเฉพาะ Group ไม่ต้องลบ Global เดิม

หน้าประวัติเป็น Read-only, แสดงเวลาของแต่ละ Revision, สถานะ checksum และอ่านรายละเอียดรุ่นเก่าได้. การสร้าง Revision ใหม่มี optimistic concurrency เพื่อป้องกันเขียนทับข้อมูลที่ผู้ใช้อื่นเพิ่งแก้

## ที่เก็บจริงและความเข้ากันได้
- Global: Data/Global/memory.json (รักษาพาธเดิม Preferences/Notes และ Revision เดิม)
- Group: Data/SessionGroups/{id}/profile-memory.json (ไฟล์ใหม่แยกจาก OU)
- OngoingUnderstanding: Data/SessionGroups/{id}/OngoingUnderstanding/understanding.sqlite (ไม่เปลี่ยน)
- EpiWeave: Data/Global/EpiWeave/ (ไม่เปลี่ยน)

การอ่าน Global Memory เดิมไม่เปลี่ยนไฟล์; เมื่อแก้ไขครั้งแรก ระบบเก็บ Snapshot รุ่นก่อนใน History แบบมี checksum. Checksum เป็น SHA-256 ตรวจความสอดคล้องของ Revision ไม่ใช่ Digital Signature และไม่ใช่ระบบ Backup

การลบ Session อย่างเดียวไม่ลบ Group Memory; การลบ SessionGroup ตามคำสั่งเดิมลบ Group Memory ของ Group นั้นด้วย แต่ไม่ลบ Global Memory และ EpiWeave

## API
Global: GET/PUT /api/memory/global, GET /api/memory/global/revisions, GET /api/memory/global/revisions/{revision}, GET /api/memory/global/verify

Group: GET/PUT /api/groups/{gid}/memory, GET /api/groups/{gid}/memory/revisions, GET /api/groups/{gid}/memory/revisions/{revision}, GET /api/groups/{gid}/memory/verify

ตัวอย่าง PUT body: {"expectedRevision":3,"preferences":"ตอบภาษาไทย","notes":"...","observations":"...","inferences":"...","retention":5}

## ทดสอบ
- node --test tests/profile-memory.test.js (Retention 5/2/0, Compatibility, Checksum และ OU 9 Revision ไม่ถูกตัด)
- node --test tests/*.test.js (Core regression)
- node tests/live-two-level-memory-ui-smoke.js (Chromium)
- scripts/Test-Portable-Relocation.ps1 (ติดตั้งจำลองจาก ZIP ที่ย้ายโฟลเดอร์)

## ข้อจำกัด
รุ่นนี้จัดการ Memory profile ผ่านฟอร์มข้อความ ยังไม่เพิ่ม AI auto-synthesis หรือเก็บ Provenance/Confidence ต่อข้อความโดยอัตโนมัติ. Observations และ Inferences เป็นข้อมูลที่อาจไม่ถูกต้อง ต้องแก้ไขได้ ไม่ควรใช้เพื่ออนุมานอัตลักษณ์หรือคุณลักษณะอ่อนไหวจากพฤติกรรม
