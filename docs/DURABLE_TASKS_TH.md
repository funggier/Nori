# Nori Durable Tasks — คู่มือการทำงานต่อข้าม Session (v0.11.0)

## เป้าหมาย

**Durable Tasks** เป็น Module ของ Nori Core ที่เก็บสถานะของงานต่อเนื่องแยกตาม SessionGroup และแยกจากทั้งประวัติ Chat และ OngoingUnderstanding (ความจำระยะยาวเชิงข้อเท็จจริง) โดยบันทึกข้อมูลลงใน Portable Data เพื่อย้ายโฟลเดอร์พร้อมโปรแกรมได้

**ขอบเขตเวอร์ชัน 0.11.0:** มี Task Ledger, ขั้นตอนงาน, Checkpoint, Tool Action Journal, การป้องกันเรียก Tool ที่เคยสำเร็จซ้ำด้วยอาร์กิวเมนต์เดิม, การพัก/กู้คืนหลัง Core Restart และการทำงานต่อใน Session ใหม่ **โดยผู้ใช้สามารถเลือก Task เองหรือใช้ปุ่มส่งต่อใน UI เพื่อแนบ Task ที่เลือกไว้ และยังต้องส่งข้อความ Chat เอง**. ยังไม่มี Background Scheduler/Autonomous Continuous Loop หรือระบบสร้าง Session อัตโนมัติเมื่อ Context เต็ม

## วิธีใช้งานผ่านหน้าเว็บ

1. เปิด Nori ที่ `http://127.0.0.1:8787/` และเลือก SessionGroup
2. กด **Tasks** ที่มุมบนของหน้า Chat → กรอกเป้าหมาย และขั้นตอนเริ่มต้น (หนึ่งบรรทัดต่อหนึ่งขั้นตอน) → **สร้าง Task และเลือกใช้**
3. พิมพ์งานให้ AI เช่น “ช่วยวางแผนขั้นตอนแรกของ Task นี้และเริ่มทำภายใต้สิทธิ์ Plugins ที่ผมอนุญาต”
4. Nori อ่าน Task Goal, ขั้นตอน, Summary, ผลตอบก่อนหน้า และ Action Ledger ที่ยืนยันสำเร็จแล้ว ก่อนคุยต่อ โดยไม่สั่ง Tool เดิมให้อัตโนมัติ
5. เมื่อ Chat จบ Task จะอยู่ในสถานะ `paused` และเก็บ `lastAnswer` ไว้ พร้อมบันทึกจำนวนและสถานะ Tool Actions
6. เปิด **Tasks** อีกครั้งเพื่อแก้ไข Checkpoint/ขั้นตอนและปรับสถานะแต่ละขั้น เช่น “ตรวจสอบสำเร็จ”
7. สำหรับการทำงานต่อ ให้กด **ส่งต่อ** บนหน้า Chat ตรวจสรุปและยืนยันสร้าง Session ใหม่ โดย Task ที่เลือกอยู่จะถูกเชื่อมให้โดยอัตโนมัติ (หรือสร้าง Session ใหม่แล้วเลือก Task เดิมด้วยตนเองก็ได้) → ส่งคำสั่ง Chat ใน Session ใหม่
8. เมื่อยืนยันผลงานแล้วด้วยตนเอง ให้เปลี่ยนสถานะ Task เป็น `completed`; Nori จะไม่เดาว่างานเสร็จเพียงเพราะ AI ตอบข้อความ

### เมื่อ Tool ถูกขัดจังหวะ

กรณี Core หยุดหลังเริ่มส่งคำสั่งภายนอก แต่ก่อนรับผลยืนยัน คำสั่งนั้นอาจสำเร็จไปแล้วบางส่วน Nori จะบันทึก Action ว่า **`uncertain`** และ Task ว่า **`needs_review`**:

- **ห้าม Replay อัตโนมัติ:** Task จะทำงานต่อไม่ได้ก่อนตรวจผลจริง
- ตรวจสอบปลายทางตามชนิดงาน เช่น ไฟล์ที่ถูกเขียน, Git commit, API transaction, หรือ state ของโปรแกรมปลายทาง
- เข้า Tasks → Task ที่ต้องตรวจ → **ตรวจสอบผลและยืนยัน** แล้วเลือกผล `verified_succeeded` / `verified_failed` / `not_executed`
- เขียนหลักฐานที่ตรวจสอบด้วยตัวเอง (อย่างน้อย 10 ตัวอักษร) จากนั้นเลือก Task และส่ง Chat ใหม่เพื่อดำเนินงานต่อ
- ต้องจำไว้ว่า “ตรวจว่าไม่สำเร็จ” อาจหมายถึง **มีผลบางส่วนแล้ว** ก่อนสั่งใหม่ควรตรวจ State ภายนอกให้ครบ

ถ้า Core หยุดระหว่างรอ **Ask Before Use** ระบบจะยกเลิกคำอนุญาตเก่าและพัก Task โดย **ไม่** ย้าย Ticket อนุมัติเดิมไป Session ใหม่

> ดูการวัด Context และข้อควรระวังของ Safe Handoff เพิ่มเติมที่ [CONTEXT_HANDOFF_TH.md](CONTEXT_HANDOFF_TH.md)

## AI Task Plan Proposal (เพิ่มใน v0.9.0)

เมื่อสร้าง Task แล้วสามารถเปิด **Tasks → เลือก Task → ให้ AI เสนอขั้นตอนงาน** โดยต้องเลือก Ollama Model ในหน้า Chat ไว้ก่อน

1. Nori ส่ง Goal, Summary, ขั้นตอนเดิมและ Checkpoint ให้โมเดลที่เลือก **เพื่อขอ JSON ข้อเสนอ** โดยไม่เปิด Tool Calling
2. Model เสนอ 1–12 ขั้นตอนตามคำสั่ง (API ปฏิเสธผลที่มีจำนวนเกิน 30 หรือรูปแบบไม่ถูกต้อง) และคืนเหตุผล/ข้อควรระวังที่โมเดลเขียน
3. การสร้างข้อเสนอ **ไม่มีผลต่อ Task ที่บันทึกไว้** ไม่แก้ Status/Steps และไม่เรียก Plugin หรือ Tool
4. ผู้ใช้ตรวจทานและแก้ชื่อขั้นตอนในหน้าต่าง Preview ได้ จากนั้นกด **อนุมัติและเพิ่มขั้นตอน** จึงบันทึก
5. ขั้นตอนใหม่ถูกเพิ่มเป็น `pending` เท่านั้น ถ้าชื่อซ้ำกับที่มีแล้วจะข้าม ไม่ลบ/รีเซ็ตขั้นตอนเดิมที่เป็น `verified` หรือ `in_progress`
6. Preview Token ใช้งานได้ครั้งเดียวภายใน 10 นาที ผูกกับ SessionGroup/Task และ Task Revision; ถ้ามีการแก้ Task ระหว่างนั้นจะต้องขอข้อเสนอใหม่
7. Task ที่กำลัง `running`, `needs_review`, `completed` หรือ `cancelled` ไม่สามารถใช้ AI Plan Proposal ได้ และจะไม่ข้ามกฎ Reconciliation

นี่คือ **การเสนอแผนที่ต้องให้มนุษย์อนุมัติ** ไม่ใช่ Background Scheduler หรือระบบตรวจสอบความสำเร็จของขั้นตอนโดย AI ผลจากโมเดลยังอาจผิดพลาดได้ ผู้ใช้ควรตรวจสอบก่อนยืนยัน การ Generate แผนต้องติดต่อ Ollama ที่ตั้งค่าไว้และส่งข้อมูล Task ไปยัง Model Provider ที่เลือก

## Evidence-backed Step Progress (เพิ่มใน v0.10.0)

ในหน้า **Tasks → เลือก Task → ความคืบหน้าและหลักฐาน** ระบบจะแสดงสถานะรายขั้นตอน พร้อมแยกความแตกต่างระหว่าง:
- **verified พร้อมหลักฐาน:** ผู้ใช้กด **บันทึกสถานะพร้อมหลักฐาน** และส่งข้อความบรรยายสิ่งที่ตนตรวจจริงอย่างน้อย 20 ตัวอักษร โดยอาจเลือกเชื่อมเลข Tool Action ที่สำเร็จใน Task เดียวกัน
- **verified ที่ไม่มีหลักฐานประกอบ:** เป็นสถานะที่ตั้งด้วยระบบเดิม เช่น dropdown ขั้นตอน ไม่มี Operator Attestation จึง **ไม่ถูกนับ** ใน `verifiedWithAttestation`

ขั้นตอนใหม่: เลือกขั้นตอน → กด **บันทึกสถานะพร้อมหลักฐาน** → กำหนด `pending`, `in_progress`, `blocked`, `skipped` หรือ `verified` → ใส่เหตุผล/หลักฐานที่ตรวจ → (ไม่บังคับ) เลือก Tool Action ที่สำเร็จ → ยืนยันบันทึก

**ข้อจำกัดของหลักฐาน:** หลักฐานนี้เป็น *คำยืนยันของผู้ใช้ผ่าน localhost API* ไม่ใช่หลักฐานเข้ารหัสที่พิสูจน์ความสำเร็จโดยอิสระ, การยืนยันตัวตน, digital signature หรือผลตรวจด้วยเครื่องมือภายนอกแบบอัตโนมัติ การคืน `success` จาก Tool หรือ AI รายงานว่าเสร็จ **ไม่ทำให้ขั้นตอนมี attestation เอง**. เมื่อ Task อยู่ใน `running`, `needs_review`, `completed`, `cancelled` หรือติด Action `uncertain` จะไม่สามารถบันทึกความคืบหน้าผ่าน API นี้ได้

ทุกรายการที่กดยืนยันด้วย Flow ใหม่จะเพิ่ม `progressEvents` (สูงสุด 500 รายการ) พร้อมเวลา, สถานะก่อน/หลัง, หมายเหตุ, SHA256 ของชื่อขั้นตอน และ Action IDs ที่อ้างอิง โดยเก็บใน `task.json` ภายใน `Data/` ของ SessionGroup เดิม ไม่คัดลอกข้อมูลเหล่านี้ไปใน Release. หากแก้ชื่อขั้นตอนที่เคยมี attestation หลักฐานบนขั้นตอนจะถูกยกเลิกความสัมพันธ์อย่างปลอดภัย ส่วน event เดิมยังอยู่ในประวัติ

**ความเข้ากันได้:** หน้าต่างแก้ขั้นตอนเดิมที่ให้เลือก `verified` ได้ยังคงอยู่ แต่จะไม่ถือเป็น attestation; แนะนำให้ใช้ปุ่มใหม่สำหรับการยืนยันที่ต้องการหลักฐาน ใน Task เก่าที่ `verified` อยู่แล้วสามารถกดปุ่มใหม่เพื่อเพิ่ม attestation ให้สถานะเดิมได้

## ที่เก็บข้อมูลและความเป็น Portable

```text
Nori/
  Data/
    SessionGroups/
      <group-id>/
        Tasks/
          <task-id>/
            task.json
```

ตัว Task เก็บเลข Revision, Goal, Step Status, Summary, Checkpoint, Last Answer และ Action Ledger ตาม SessionGroup ไม่อ้างพาธติดตั้งแบบ Absolute ใช้ฟังก์ชัน Atomic Write ที่เขียนไฟล์ชั่วคราวก่อน Rename เพื่อหลีกเลี่ยงไฟล์ JSON เขียนค้างระหว่างการอัปเดต

- เมื่อ **ลบ Session** ตัว Task ยังคงอยู่ใน SessionGroup เพื่อใช้ทำงานต่อจาก Session อื่น
- เมื่อ **ลบ SessionGroup** โฟลเดอร์ Tasks และข้อมูลทั้งหมดของกลุ่มนั้นจะถูกลบตามนโยบายเดิม
- `Data/` ไม่รวมใน Release ZIP; หากต้องการย้ายโปรแกรมพร้อมงานเดิมต้องย้ายโฟลเดอร์ `Data/` ของตัวเองตามไปด้วย
- OngoingUnderstanding ยังคงแยกเก็บ SQLite Revision History; ไม่ควรถือว่า Task Progress เท่ากับความจำเชิงข้อเท็จจริง

## Tool Action Ledger และ Idempotency

Nori บันทึกข้อมูล Action **ก่อนเรียก Broker.execute** เสมอ:

```text
awaiting_approval → dispatching → succeeded
                  ↘ denied / blocked
dispatching       ↘ uncertain → operator reconciliation
```

Ledger เก็บ `pluginId`, ชื่อ Tool, ประเภทความเสี่ยง, Hash SHA-256 ของอาร์กิวเมนต์, สถานะ, เวลา, External Action ID เมื่อมี และบันทึกการตรวจสอบโดยผู้ใช้

- ไม่เขียน Raw Tool Arguments, Credential หรือเนื้อหาเอกสารใน Ledger โดยตรง แต่ **Task Goal / Summary / Last Answer** ที่ผู้ใช้ให้ไว้อาจมีข้อมูลส่วนตัว จึงควรปกป้อง `Data/`
- การเรียก **Tool ที่มีผลข้างเคียง** ซ้ำภายใน Task ด้วย Plugin, Tool และ Arguments เดิมหลังเคยสำเร็จจะถูกบล็อก; ส่วนคำสั่ง `read-only` ทำซ้ำได้
- การเรียกซ้ำที่จำเป็นจริงควรสร้าง Task ใหม่หรือระบุการกระทำครั้งใหม่ให้ชัดเจนอย่างปลอดภัย ไม่ใช้การ Replay จาก Journal โดยพลการ
- หาก Ledger เขียนไม่ได้ จะไม่ส่ง Tool ต่อ (Fail Closed)
- ห้ามตีความ `status=success` ของ Broker ว่าได้รับการตรวจสอบขั้นสุดท้ายจากมนุษย์เสมอ; Step `verified` ควรมาจากหลักฐานจริง
- การสั่ง Tool โดย **ไม่ผูก Task** ยังทำงานแบบ Chat เดิมและไม่มี Durable Action Journal ของ Task; ต้องเลือก Task ก่อนจึงจะเข้า Workflow นี้

## Core API

ต้องใช้เฉพาะ Localhost จนกว่าจะมี Authentication (ยังไม่รองรับ LAN):

| วิธี | API | หน้าที่ |
| --- | --- | --- |
| `GET` | `/api/groups/:gid/tasks` | List Tasks ของกลุ่ม |
| `POST` | `/api/groups/:gid/tasks` | สร้าง Task โดยส่ง `goal,steps,sessionId` |
| `GET` | `/api/groups/:gid/tasks/:tid` | รายละเอียด/Checkpoint/Action Ledger |
| `PATCH` | `/api/groups/:gid/tasks/:tid` | แก้ Goal/Summary/Steps/Status พร้อม `expectedRevision` |
| `GET` | `/api/groups/:gid/tasks/:tid/progress` | สรุปจำนวนขั้นตอน, แยก attested / legacy verified และอ่าน Progress Events |
| `POST` | `/api/groups/:gid/tasks/:tid/progress` | บันทึกสถานะและหลักฐานหลังผู้ใช้ยืนยัน (`expectedRevision,stepId,status,note,actionIds,confirmed:true`) |
| `POST` | `/api/groups/:gid/tasks/:tid/reconcile` | ผู้ใช้ยืนยันสถานะ Action `uncertain` พร้อมหลักฐาน |
| `POST` | `/api/groups/:gid/tasks/:tid/plan-preview` | รับข้อเสนอจากโมเดลโดยไม่แก้ Task (ส่ง `expectedRevision,model`) |
| `POST` | `/api/groups/:gid/tasks/:tid/plan-apply` | ยืนยันข้อเสนอ Token แบบใช้ครั้งเดียว (ส่ง `token,expectedRevision,steps,confirmed:true`) |
| `POST` | `/api/groups/:gid/sessions/:sid/chat` | ส่ง Chat เดิม โดยเพิ่ม `taskId` เพื่อทำงานภายใต้ Task ที่เลือก |

**API ไม่ทำงานในเบื้องหลัง:** การสร้าง Task ไม่ได้เปิด Agent ทันที; การทำงานต้องเกิดจาก Chat ที่ผู้ใช้ส่ง และ Agent จะยังใช้ Permission ของ Plugins / Ask Before Use / Allow All ตามเดิม

## ข้อจำกัดที่เหลือ

- AI สามารถ **เสนอขั้นตอน** ให้ตรวจทานได้แล้ว แต่ยังไม่อัปเดตสถานะ/ความสำเร็จของขั้นตอนเอง และไม่มี AI Tool สำหรับปรับแผนที่ได้รับอนุมัติ
- ยังไม่มี Scheduler สำหรับให้ Nori ทำงานเองระหว่างที่ผู้ใช้ไม่ได้ส่ง Chat, ไม่มีอัตโนมัติสร้าง Session ใหม่เมื่อ Context เต็ม และไม่มี Dynamic Context Compression แบบเต็ม
- ยังไม่ได้ตรวจการนำ Workflow นี้ไปใช้กับระบบ External Tools ทุกชนิดโดยเฉพาะที่ไม่มี Idempotency Key ฝั่งผู้ให้บริการ
- ยังไม่มี OS Sandbox สำหรับ Tool ทำงานกับเครื่องหรือ Authentication สำหรับ LAN
- กรณีต้องตรวจสอบ Tool Action จริง ให้ยืนยันจากปลายทางก่อนเสมอ เพราะ Nori ไม่สามารถรับรองว่าการ Crash เกิดก่อนหรือหลัง Side Effect ได้

## ทดสอบ

```powershell
npm test
node --test tests/durable-tasks.test.js tests/task-planning.test.js
node tests/live-task-planning-smoke.js qwen3.5:4b
node tests/live-task-planning-ui-smoke.js
node tests/live-task-progress-ui-smoke.js
powershell -NoProfile -ExecutionPolicy Bypass -File Build-Portable.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/portable-relocation-smoke.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/portable-lifecycle-smoke.ps1
```