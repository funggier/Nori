# Nori Durable Tasks — คู่มือการทำงานต่อข้าม Session (v0.8.0)

## เป้าหมาย

**Durable Tasks** เป็น Module ของ Nori Core ที่เก็บสถานะของงานต่อเนื่องแยกตาม SessionGroup และแยกจากทั้งประวัติ Chat และ OngoingUnderstanding (ความจำระยะยาวเชิงข้อเท็จจริง) โดยบันทึกข้อมูลลงใน Portable Data เพื่อย้ายโฟลเดอร์พร้อมโปรแกรมได้

**ขอบเขตเวอร์ชัน 0.8.0:** มี Task Ledger, ขั้นตอนงาน, Checkpoint, Tool Action Journal, การป้องกันเรียก Tool ที่เคยสำเร็จซ้ำด้วยอาร์กิวเมนต์เดิม, การพัก/กู้คืนหลัง Core Restart และการทำงานต่อใน Session ใหม่ **โดยผู้ใช้เลือก Task และส่งข้อความ Chat เอง**. ยังไม่มี Background Scheduler/Autonomous Continuous Loop หรือระบบสร้าง Session อัตโนมัติเมื่อ Context เต็ม

## วิธีใช้งานผ่านหน้าเว็บ

1. เปิด Nori ที่ `http://127.0.0.1:8787/` และเลือก SessionGroup
2. กด **Tasks** ที่มุมบนของหน้า Chat → กรอกเป้าหมาย และขั้นตอนเริ่มต้น (หนึ่งบรรทัดต่อหนึ่งขั้นตอน) → **สร้าง Task และเลือกใช้**
3. พิมพ์งานให้ AI เช่น “ช่วยวางแผนขั้นตอนแรกของ Task นี้และเริ่มทำภายใต้สิทธิ์ Plugins ที่ผมอนุญาต”
4. Nori อ่าน Task Goal, ขั้นตอน, Summary, ผลตอบก่อนหน้า และ Action Ledger ที่ยืนยันสำเร็จแล้ว ก่อนคุยต่อ โดยไม่สั่ง Tool เดิมให้อัตโนมัติ
5. เมื่อ Chat จบ Task จะอยู่ในสถานะ `paused` และเก็บ `lastAnswer` ไว้ พร้อมบันทึกจำนวนและสถานะ Tool Actions
6. เปิด **Tasks** อีกครั้งเพื่อแก้ไข Checkpoint/ขั้นตอนและปรับสถานะแต่ละขั้น เช่น “ตรวจสอบสำเร็จ”
7. สร้าง Session ใหม่ภายใน **SessionGroup เดิม** แล้วเลือก Task เดิมในเมนู Tasks → ส่งคำสั่ง Chat เพื่อทำงานต่อในบริบทใหม่
8. เมื่อยืนยันผลงานแล้วด้วยตนเอง ให้เปลี่ยนสถานะ Task เป็น `completed`; Nori จะไม่เดาว่างานเสร็จเพียงเพราะ AI ตอบข้อความ

### เมื่อ Tool ถูกขัดจังหวะ

กรณี Core หยุดหลังเริ่มส่งคำสั่งภายนอก แต่ก่อนรับผลยืนยัน คำสั่งนั้นอาจสำเร็จไปแล้วบางส่วน Nori จะบันทึก Action ว่า **`uncertain`** และ Task ว่า **`needs_review`**:

- **ห้าม Replay อัตโนมัติ:** Task จะทำงานต่อไม่ได้ก่อนตรวจผลจริง
- ตรวจสอบปลายทางตามชนิดงาน เช่น ไฟล์ที่ถูกเขียน, Git commit, API transaction, หรือ state ของโปรแกรมปลายทาง
- เข้า Tasks → Task ที่ต้องตรวจ → **ตรวจสอบผลและยืนยัน** แล้วเลือกผล `verified_succeeded` / `verified_failed` / `not_executed`
- เขียนหลักฐานที่ตรวจสอบด้วยตัวเอง (อย่างน้อย 10 ตัวอักษร) จากนั้นเลือก Task และส่ง Chat ใหม่เพื่อดำเนินงานต่อ
- ต้องจำไว้ว่า “ตรวจว่าไม่สำเร็จ” อาจหมายถึง **มีผลบางส่วนแล้ว** ก่อนสั่งใหม่ควรตรวจ State ภายนอกให้ครบ

ถ้า Core หยุดระหว่างรอ **Ask Before Use** ระบบจะยกเลิกคำอนุญาตเก่าและพัก Task โดย **ไม่** ย้าย Ticket อนุมัติเดิมไป Session ใหม่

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
| `POST` | `/api/groups/:gid/tasks/:tid/reconcile` | ผู้ใช้ยืนยันสถานะ Action `uncertain` พร้อมหลักฐาน |
| `POST` | `/api/groups/:gid/sessions/:sid/chat` | ส่ง Chat เดิม โดยเพิ่ม `taskId` เพื่อทำงานภายใต้ Task ที่เลือก |

**API ไม่ทำงานในเบื้องหลัง:** การสร้าง Task ไม่ได้เปิด Agent ทันที; การทำงานต้องเกิดจาก Chat ที่ผู้ใช้ส่ง และ Agent จะยังใช้ Permission ของ Plugins / Ask Before Use / Allow All ตามเดิม

## ข้อจำกัดที่เหลือ

- ยังไม่มี **การวางแผน/อัปเดต Task โดย AI ผ่าน Tool โดยตรง** ต้องใช้ UI/API สำหรับการเปลี่ยน Task Plan และ Checkpoint ของงาน
- ยังไม่มี Scheduler สำหรับให้ Nori ทำงานเองระหว่างที่ผู้ใช้ไม่ได้ส่ง Chat, ไม่มีอัตโนมัติสร้าง Session ใหม่เมื่อ Context เต็ม และไม่มี Dynamic Context Compression แบบเต็ม
- ยังไม่ได้ตรวจการนำ Workflow นี้ไปใช้กับระบบ External Tools ทุกชนิดโดยเฉพาะที่ไม่มี Idempotency Key ฝั่งผู้ให้บริการ
- ยังไม่มี OS Sandbox สำหรับ Tool ทำงานกับเครื่องหรือ Authentication สำหรับ LAN
- กรณีต้องตรวจสอบ Tool Action จริง ให้ยืนยันจากปลายทางก่อนเสมอ เพราะ Nori ไม่สามารถรับรองว่าการ Crash เกิดก่อนหรือหลัง Side Effect ได้

## ทดสอบ

```powershell
npm test
node --test tests/durable-tasks.test.js
powershell -NoProfile -ExecutionPolicy Bypass -File Build-Portable.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/portable-relocation-smoke.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/portable-lifecycle-smoke.ps1
```
