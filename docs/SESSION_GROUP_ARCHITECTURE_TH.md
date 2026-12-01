# Nori — SessionGroup Architecture (Draft)

## เป้าหมาย

ทุก Session อยู่ภายใน SessionGroup (รูปแบบคล้าย Projects ของ ChatGPT) ไม่มีแชท standalone ผู้ใช้เปิดหลาย Group และเพิ่ม Session ในแต่ละ Group ได้โดยตรง เมื่อ Context เต็มหรือเปลี่ยน Session/Model สามารถสั่ง "ทำต่อ" จากสถานะถาวร ไม่ต้องเล่าโจทย์ใหม่ทั้งหมด

## ขอบเขตข้อมูล

- **Global:** ความชอบ/สไตล์ผู้ใช้, Global Memory, Plugin installation catalog, settings พื้นฐาน
- **SessionGroup:** Group ID, Goal, Understanding key/revision, Task ledger, workspace, Plugin enablement/permissions
- **Session:** Session ID, model/provider, transcript, context usage, timestamps, checkpoints, references
- **Task/Execution:** durable operations, owner, dependencies, side effects, evidence, idempotency receipts

## โมดูลเชิงตรรกะ

- **Group Registry:** ID, ชื่อกลุ่ม, เป้าหมาย, config และ Session membership
- **Session Registry:** Session ID, Group ID, Provider/Model, state, lineage
- **Global Memory:** ข้อมูลผู้ใช้ที่ใช้ข้ามกลุ่มได้ตามสิทธิ์
- **OngoingUnderstanding Adapter:** อ่านและบันทึก Understanding แยก `project_id` ต่อ Group พร้อม revision control
- **Task Ledger / Checkpoint Store:** durable task state, dependencies, operation receipts, references
- **Context Bootstrap:** เลือก Goal, Decisions, Group Understanding, Global Preferences และ Task state ที่เกี่ยวข้องให้ Session ใหม่
- **Continuation Controller:** reconcile สถานะจริงก่อน resume และหลีกเลี่ยง side effect ซ้ำ
- **Model Adapter:** เลือก provider/model ตามความสามารถจริง
- **Unified Plugin Registry:** ให้แต่ละ Group ค้นหา/เข้าถึง Skill & Tools ที่ได้รับอนุญาต; ไม่มี Skill Manager แยก

## Handoff ขั้นต้น

1. เปิด Group และ Session ผ่าน Core API
2. Agent ทำงานพร้อมบันทึกผลที่ตรวจสอบได้ลง Task Ledger และ Checkpoint
3. เมื่อ Context ใกล้เต็ม ผู้ใช้สั่งหยุด หรือ Model เปลี่ยน ให้สร้าง Checkpoint
4. อ่าน Understanding ล่าสุดของ Group แล้ว reconcile/save โดยใช้ `expected_revision` เพื่อป้องกัน stale overwrite
5. เปิด Session ใหม่ใน Group เดิม; bootstrap เฉพาะความรู้และหลักฐานที่จำเป็น
6. ก่อน resume ตรวจสอบสถานะไฟล์ Repository Process และ Resource จริง
7. ดำเนินงานต่อโดยไม่เรียก side effect ซ้ำ

## การทำงานพร้อมกัน

รุ่นแรกควรเริ่มจาก **หนึ่ง active execution owner ต่อ Group** เพื่อให้ resume และ audit ได้ง่ายขึ้น แต่รองรับหลาย Group ในระบบพร้อมกัน; ต่อไปจึงเพิ่ม multi-session parallel work ด้วย lease, ownership, revision conflict, resource limits และ operation idempotency

## OngoingUnderstanding ไม่ใช่

- Message history ทั้งหมดของ Session
- กระบวนการรัน, คิว Tool หรือ ledger ของ side effects
- แหล่งยืนยันสถานะ Repository/Files/Services ในเวลาจริง
- เครื่องมือป้องกันการเขียนข้อมูลชนกันโดยไม่มีกฎเพิ่มเติม

## Acceptance Tests

1. สร้าง Group A/B และ Session ภายในแต่ละกลุ่มเท่านั้น
2. Group A/B มี Understanding แยกกัน และ Global Memory ถูกใช้ข้ามกลุ่มตามขอบเขตสิทธิ์
3. Session A ส่งต่อให้ Session B ใน Group เดิมเมื่อ Context เต็มได้
4. Session B ไม่ต้องโหลด transcript ทั้งหมดเพื่อทำต่อ
5. เปลี่ยนโมเดลแล้ว restore ได้ในกรณีที่โมเดลใหม่รองรับงานนั้น
6. ปิด Browser/Refresh แล้ว Core แสดงสถานะจริง
7. stale Understanding revision ต้องไม่ทำข้อมูลเดิมหาย
8. task state ต้องไม่ทำงานซ้ำเมื่อ Restart และ tool invocations ต้องผ่านสิทธิ์ราย Group

**หมายเหตุ:** การเปิด Session ใหม่อัตโนมัติขึ้นกับ provider; ต้องมี manual fallback
