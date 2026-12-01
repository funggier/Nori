# Nori — Session Group Architecture (Draft)

## เป้าหมายของ MVP

ให้ผู้ใช้เปิด Session ใหม่ในกลุ่มเดิมแล้วสั่งว่า "ทำต่อ" ได้โดยที่ Agent รู้เป้าหมายและขั้นตอนค้างจากข้อมูลถาวร โดยไม่ขึ้นกับความยาว Context ของ Session ก่อนหน้า

## องค์ประกอบเชิงตรรกะ

- **Group Registry:** ID, ชื่อกลุ่ม, Goal, การตั้งค่า, สมาชิก Session, ACL
- **Session Registry:** ID, Group ID, Model/Provider, เวลาเริ่ม-จบ, สถานะ, การเชื่อมโยง Session ก่อนหน้า
- **Task Ledger:** Task ID, dependency, owner, progress, pending action, execution receipts, idempotency key
- **Checkpoint Store:** สถานะที่เพียงพอต่อการทำต่อ และการอ้างอิงไฟล์หรือหลักฐานจริง
- **Understanding Adapter:** อ่าน/บันทึก OngoingUnderstanding ตาม project_id และ revision; รวมความเข้าใจโดยไม่ลบข้อสรุปสำคัญ
- **Context Bootstrap:** สร้าง Working Context ที่จำเป็นสำหรับ Session ใหม่โดยเลือกข้อมูลเกี่ยวข้องกับงาน
- **Continuation Controller:** ตรวจสอบสถานะจริงก่อน Resume; หลีกเลี่ยงกระทำซ้ำหากผลลัพธ์เดิมทำสำเร็จแล้ว
- **Model Adapter:** เลือก provider/model ตาม capability และส่งคำขอแบบไม่ผูก session backend กับ provider
- **Policy & Resource Gate (future):** ตรวจขอบเขตสิทธิ์และทรัพยากรก่อนเรียกใช้เครื่องมือจริง

องค์ประกอบเป็น **ขอบเขตโมดูลเชิงตรรกะ** ไม่จำเป็นต้องแยกเป็นโปรเซสหรือบริการตั้งแต่แรก

## Flow ขั้นต้น

1. ผู้ใช้สร้าง Group และ Goal
2. เปิด Session แรก; Agent โหลดความเข้าใจล่าสุดและข้อมูล Task
3. ดำเนินงาน โดยบันทึกผลลัพธ์และอ้างอิงหลักฐานที่ตรวจสอบได้
4. เมื่อมีเหตุผลต้องส่งต่อ (Context ใกล้เต็ม, หยุด, เปลี่ยน Model หรือผู้ใช้สั่ง) สร้าง Checkpoint
5. อ่าน revision ล่าสุดจาก OngoingUnderstanding; reconcile และ save ด้วย expected_revision หากเกิด stale revision ต้องอ่านใหม่และ merge ก่อน retry
6. ปิดหรือพัก Session เดิม; Session ใหม่เปิดใน Group เดิม
7. Bootstrap Session ใหม่ด้วย Goal, Decisions, ข้อมูล Task/Checkpoint และ Evidence ที่เกี่ยวข้อง
8. Reconcile สถานะจริงของเครื่องมือ/Repository/ไฟล์ ก่อนทำต่อ
9. เริ่ม Task ถัดไปโดยไม่ทำผลลัพธ์เดิมซ้ำ

## Non-goals ของ OngoingUnderstanding

- ไม่ใช่ที่เก็บประวัติข้อความดิบทั้งหมด
- ไม่ใช่ Execution Ledger หรือเครื่องมือบันทึก process state
- ไม่ถือว่าข้อความสังเคราะห์เป็นหลักฐานยืนยันสถานะภายนอกโดยตัวมันเอง
- ไม่รับประกันว่าการเขียนพร้อมกันหลาย Session จะปลอดภัยหากไม่มี concurrency policy เพิ่ม

## Multi-session ในอนาคต

เริ่มจาก **หนึ่ง active execution owner ต่อ Group** ก่อน; ต่อไปอาจแบ่งงานให้หลาย Session พร้อมกัน โดยใช้ ownership, lease, optimistic concurrency, idempotent operations และ resource reservations

## Acceptance Tests ที่เสนอ

1. เริ่ม Task ใน Session A บันทึก Checkpoint ปิด A เปิด B แล้วทำต่อสำเร็จ
2. B ไม่จำเป็นต้องได้รับประวัติแชตทั้งหมด
3. สร้าง Session B ด้วย Model อีกตัวแล้วนำสถานะงานเดิมกลับมาได้ (หากโมเดลรองรับงานนั้น)
4. จำลอง Context เต็ม, ขัดข้องและรีสตาร์ต แล้วไม่มี side effect ซ้ำ
5. ตรวจพบเมื่อไฟล์จริง/Repository เปลี่ยนจาก Checkpoint และขอประเมินใหม่
6. จำลอง concurrent save revision conflict และยืนยันว่าข้อมูลเดิมไม่หาย
7. ไม่เรียกคำสั่งมีผลจริงจาก Pending Task หากไม่มี permission ที่จำเป็น

**หมายเหตุ:** การเปิด Session ใหม่โดยอัตโนมัติขึ้นกับความสามารถและ API ของ provider; หาก provider ไม่รองรับ ต้องมีเส้นทางส่งต่อแบบ Manual ที่ให้ผลด้านความต่อเนื่องเหมือนกัน
