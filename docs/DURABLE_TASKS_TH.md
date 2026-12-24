# งานที่ผูกกับ Session (Session-owned Work Items)

## หลักการ

Core คือแหล่งข้อมูลจริง (source of truth) ส่วนหน้าเว็บเป็นเพียงช่องทางอ่านและแสดงผล การ Refresh, ปิดแท็บ, SSE disconnect หรือเปิดหน้าเว็บใหม่ต้องไม่ทำให้สถานะงานที่บันทึกแล้วหายไป และไม่ต้องรอให้โมเดลส่งข้อมูลซ้ำ

งานแต่ละรายการเป็นของ Session เดียว โดยมี `sessionId` เป็นเจ้าของปัจจุบัน และ `originSessionId` เก็บแหล่งกำเนิดไว้เพื่อ provenance

- การเปิด Session จะอ่าน Work Items จาก Durable Task Storage แล้วสร้าง Work Progress UI ใหม่จากข้อมูลจริง ไม่พึ่งข้อมูลใน browser memory
- งานยังแสดงอยู่เมื่อ Session idle, paused, needs_review หรือ completed ตราบใดที่ Session เจ้าของงานยังอยู่
- Task ที่สร้างผ่าน API ต้องระบุ `sessionId`; การ list Work Items ต้องระบุ Session ด้วย
- การเริ่ม Task จาก Session อื่นโดยไม่มี Handoff ที่ถูกต้องถูกปฏิเสธ
- Context Handoff จะย้าย ownership ของ Task ไปยัง Session ปลายทาง ไม่คัดลอก Task และไม่ replay Tool Action
- เมื่อลบ Session เจ้าของ Task ระบบลบ Task ของ Session นั้นด้วย
- เมื่อลบ Session ต้นทางหลัง Handoff งานยังคงอยู่กับ Session ปลายทาง เพราะ ownership ถูกย้ายแล้ว
- การลบ Session ที่ยังมี Task กำลังทำงานถูกปฏิเสธจนกว่าจะหยุดหรือจบงานอย่างปลอดภัย
- การลบ SessionGroup ลบข้อมูล Session และ Work Items ทั้งหมดภายในกลุ่ม

ไฟล์ Task ยังอยู่ใต้โฟลเดอร์ SessionGroup เพื่อจัดเก็บและสำรองข้อมูล แต่ความเป็นเจ้าของเชิงตรรกะเป็นระดับ Session ไม่ใช่ SessionGroup

## ข้อมูลที่ต้องคงอยู่หลัง Refresh

| สิ่งที่แสดง | แหล่งข้อมูลจริง |
| --- | --- |
| Transcript และข้อความผู้ใช้/ผู้ช่วย | Session message store |
| Work Progress, Goal, Steps และสถานะงาน | Durable Task record |
| Tool Action receipts และสถานะ uncertain | Durable Task write-ahead ledger |
| Activity และ execution checkpoints | Core activity/runtime journal |
| Context usage ล่าสุด | Session runtime snapshot / lastUsage |
| Context Handoff count | `session.json` ของ Session |
| Handoff summary และ source reference | Successor Session handoff metadata |
| Understanding / Memory | OngoingUnderstanding และ Memory storage |

ข้อมูลที่แสดงเป็น toast หรือ animation ชั่วคราวอาจหายเมื่อปิดหน้าเว็บได้ แต่ข้อมูลสถานะงาน ความคืบหน้า หลักฐาน และตัวนับต้องอ่านกลับจาก Core ได้เสมอ

## Context Handoff counter

ทุกครั้งที่สร้าง Successor Session จาก Context Handoff จะเพิ่ม `contextHandoffCount` และให้ Session ปลายทางรับค่าต่อเนื่องจาก Session ต้นทาง การ compact Context ภายใน Session เดิมก็นับเป็น Handoff เช่นกัน

การบันทึกใช้ idempotency key เพื่อป้องกันการนับซ้ำเมื่อเหตุการณ์เดิมถูกส่งหรือประมวลผลซ้ำ ค่าตัวนับอยู่ใน `session.json` ไม่ได้อยู่เฉพาะใน browser state

## API

| วิธี | API | หน้าที่ |
| --- | --- | --- |
| `GET` | `/api/groups/:gid/sessions/:sid` | อ่าน Session, `contextHandoffCount`, `workItems` และ `activeWork` |
| `GET` | `/api/groups/:gid/tasks?sessionId=:sid` | List Work Items ของ Session ที่ระบุ |
| `POST` | `/api/groups/:gid/tasks` | สร้าง Work Item โดยต้องส่ง `goal,sessionId` และอาจส่ง `steps` |
| `GET` | `/api/groups/:gid/tasks/:tid` | รายละเอียด Task, Checkpoint และ Action Ledger |
| `PATCH` | `/api/groups/:gid/tasks/:tid` | แก้ Goal/Summary/Steps/Status พร้อม `expectedRevision` |
| `GET` | `/api/groups/:gid/tasks/:tid/progress` | สรุปจำนวนขั้นตอนและ Progress Events |
| `POST` | `/api/groups/:gid/tasks/:tid/progress` | บันทึกสถานะและหลักฐานหลังผู้ใช้ยืนยัน |
| `POST` | `/api/groups/:gid/tasks/:tid/reconcile` | ผู้ใช้ยืนยันสถานะ Action `uncertain` พร้อมหลักฐาน |
| `POST` | `/api/groups/:gid/tasks/:tid/plan-preview` | รับข้อเสนอแผนโดยไม่แก้ Task |
| `POST` | `/api/groups/:gid/tasks/:tid/plan-apply` | ยืนยันข้อเสนอ Token แบบใช้ครั้งเดียว |
| `POST` | `/api/groups/:gid/sessions/:sid/chat` | ส่ง Chat ภายใต้ Session และ Work Item ที่เลือก |

การอ่านรายละเอียดหรือแก้ไข Task ด้วย ID ยังคงตรวจสอบ SessionGroup scope; การเริ่ม Chat ตรวจ ownership ของ Session เพิ่มเติมเสมอ

## ความปลอดภัยและการลบ

- ไม่ replay side-effecting Tool Actions จากการ Refresh หรือ Context Handoff
- Action ที่ยัง uncertain ยังคงต้อง reconcile ด้วยหลักฐานใหม่ ไม่ถือว่าเป็น success
- Session ที่ยังมี Task status `running` ไม่สามารถลบได้
- การลบ Session ลบ Task files ที่ Session นั้นเป็นเจ้าของ พร้อมข้อมูล Chat/Attachment ตาม lifecycle ของ Session
- หลัง Handoff การลบ Session ต้นทางจะไม่ลบ Task ที่ย้ายไปเป็นของ Successor แล้ว
