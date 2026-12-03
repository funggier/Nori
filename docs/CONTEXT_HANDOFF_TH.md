# Nori v0.11.0 — Context Budget Monitoring และ Safe Session Handoff

## สถานะ Context ที่แสดงบนหน้าแชท (เพิ่ม 4 ธันวาคม 2026)

เมื่อเปิด Session จะเห็นข้อความ **Context จำนวนที่ใช้ / ขนาด Context · เปอร์เซ็นต์** และแถบเล็กที่มุมขวาของแถบบน กดตรงสถานะเพื่อเปิด Context Budget เดิมได้ทันที

- ใช้ **`session.lastUsage.promptTokens` ที่มาจาก `prompt_eval_count` ของ Ollama จริง** เช่นเดียวกับ Core Automatic Rollover; ไม่มีตัวนับ Token อีกชุด และไม่ใช้การประมาณจากจำนวนข้อความสำหรับตัวเลขที่แสดงบนแถบ
- ขนาด Context ใช้ `context_length` ของโมเดลที่ Ollama โหลดอยู่จริงเมื่อมีค่า ผ่านตัวอ่านเดียวกับ Automatic Rollover; หากไม่ทราบจึงใช้ค่า `contextWindow` ที่กำหนดไว้ และระบุแหล่งข้อมูลใน Tooltip/Context Budget
- เป็น **จำนวน Prompt Tokens ของการเรียกโมเดลล่าสุด** ภายใน Session ไม่ใช่ยอดรวม Token ตลอดอายุ Session หรือจำนวน Token ของคำตอบ; เมื่อมี Tool Calling หลายรอบหมายถึงรอบสุดท้ายที่ Ollama รายงาน
- หากยังไม่เคยมี Token Usage ของโมเดลที่เลือก แสดง **Context —**; หากทราบจำนวนที่ใช้แต่ไม่ทราบขนาดหน้าต่าง แสดงจำนวน Tokens โดยไม่สร้างเปอร์เซ็นต์ขึ้นเอง
- รีเฟรชเมื่อเลือก Session, หลังตอบแชท, เปลี่ยนโมเดล และเปิดหน้าใหม่; แยกค่าของแต่ละ Session ไม่ดึงค่าจาก Session ก่อนหน้า
- `GET /api/groups/:groupId/sessions/:sessionId/context` เพิ่ม `nativeUsage` จากสถานะจริงเดิม โดยไม่เปลี่ยน `context` (ค่าประมาณเดิม) และ `rollover` (คำแนะนำเดิม)

## จุดประสงค์และความถูกต้องของข้อมูล

Nori แสดงตัวเลข 2 ประเภท **แยกจากกันอย่างชัดเจน**:

- **ค่าประมาณ Context ก่อนส่งคำขอ:** คำนวณจาก UTF-8 bytes ของ System Prompt/ประวัติข้อความ 40 รายการล่าสุด (รวม overhead ต่อข้อความ) โดยใช้ bytes/3 เป็น proxy **ไม่ใช่ tokenizer ของโมเดล** และอาจคลาดเคลื่อนสูงสำหรับภาษาไทย, system/tool calls, ความคิด (thinking), ภาพ และรายละเอียดของ Ollama
- **จำนวน Token จริงของการเรียกก่อนหน้า (เมื่อ Ollama รายงาน):** `prompt_eval_count` และ `eval_count` จากการตอบครั้งก่อนหน้า (Agent ที่ใช้ Tools หลายรอบแสดงรอบล่าสุด ไม่ใช่ผลรวมทั้ง Turn) บันทึกใน Session `lastUsage` ไม่ใช่การวัด Context ของคำขอถัดไป

เมื่อไม่มีการกำหนดเป้าหมาย `contextWindow` ระบบจะแสดงสถานะ `unknown` ไม่เดาว่าโมเดลมี Context กี่ Token และ **ไม่เปลี่ยน default num_ctx ของ Ollama**.

## ใช้งานผ่านหน้าเว็บ

1. เลือก SessionGroup/Session ที่ต้องการ แล้วกด **Context** ในแถบด้านบน
2. อ่านค่าประมาณ ประวัติที่ระบบใช้ และค่า Ollama รายงานล่าสุด (ถ้ามี)
3. เลือกเป้าหมาย Context Token ราย Session ระหว่าง **1,024–262,144** หรือเว้นว่างให้ Ollama จัดการตามค่าเดิม
4. กด **บันทึก Context**; Nori ส่งค่าที่กำหนดเป็น Ollama option `num_ctx` ใน Chat ครั้งต่อไป ทั้ง Chat ธรรมดาและ Chat พร้อม Tool Calling
5. หากขนาดที่ประมาณได้ถึง 80% ของเป้าหมาย Nori แสดง Near Target; 100% เป็น Over Target ทั้งสองไม่ใช่หลักฐานว่า Context ของโมเดลเต็ม และ Nori ยังไม่ตัดประวัติหรือสร้าง Session เอง

> ขนาด `num_ctx` เป็นค่าขอใช้ ไม่ใช่ขนาด Context สูงสุดที่โมเดลรับได้จริง และอาจเพิ่มการใช้ RAM/VRAM หรือเวลาในการประมวลผล ขีดจำกัดขึ้นกับโมเดลและการตั้งค่าของ Ollama

## ส่งต่อ Session โดยไม่ Replay

1. ก่อนส่งต่อ หากมีงานต่อเนื่องให้สร้าง/เลือก **Task** จากปุ่ม Tasks แล้วอัปเดต Checkpoint, Steps และ Evidence ให้ตรงตามที่ตรวจสอบจริง
2. เลือก Session ต้นทางและกด **ส่งต่อ**
3. อ่านชื่อ Session ปลายทางและทบทวนสรุปบริบทด้วยตนเอง (ไม่ใช่ AI summary ที่อ้างความถูกต้องอัตโนมัติ) ถ้ามี Task ที่เลือกไว้ จะเสนอ Summary ของ Task ให้ตรวจแก้; หากไม่มี Task ต้องกรอก Summary ด้วยตนเอง
4. กด **ยืนยันและสร้าง Session**. ระบบสร้าง Session ใหม่ใน SessionGroup เดิม ให้โมเดล/Think/Tools/Context Target ตามต้นทาง และแนบ Task reference กับ Summary ที่ยืนยัน
5. ส่ง Chat ใหม่เพื่อทำงานต่อ: Nori Core โหลด Summary, Task Goal/Steps/Checkpoint/Action Ledger ปัจจุบันของ Task ที่แนบเอง โดย **ไม่ใช้ประวัติ Messages เดิมเป็นบริบทอัตโนมัติ**
6. Session ต้นทางและ Data/SessionGroup เดิมยังอยู่ แยกข้อความและตัวเลข Token Usage ของแต่ละ Session

**ข้อกำหนดความปลอดภัย:**
- ต้องมี `confirmed=true`, `expectedSourceUpdatedAt` และ `expectedTaskRevision` (ถ้าแนบ Task) เพื่อป้องกัน stale handoff
- ต้องไม่มี Chat, Understanding Refresh หรือ AI Planning ที่รันอยู่ใน SessionGroup; ห้ามส่งต่อขณะรออนุมัติ Tool
- Task ต้องอยู่ในสถานะ `planned` หรือ `paused` และไม่มี Action `uncertain` — ถ้า `needs_review` ต้อง reconcile ด้วยหลักฐานก่อน
- ไม่ย้าย Pending Approval ticket, Run ID, Tool Calls, Messages หรือ Checkpoint ของ Session เก่า; ไม่รันคำสั่งเก่าซ้ำ
- Task Ledger เดิมเป็น Group-scoped: Action Journal, operator-attested Evidence และการป้องกัน Tool call ซ้ำยังคงอยู่ ขณะ Chat ถัดไปใช้ Task เดิม
- การยืนยันในเว็บเป็นการกระทำของผู้ใช้ผ่าน localhost; **ยังไม่มี Authentication หรือการยืนยันตัวตนแบบลายเซ็นดิจิทัล**

## API

- `GET /api/groups/:groupId/sessions/:sessionId/context` — Snapshot ของ Context โดยแยกค่าประมาณและค่าจริงครั้งก่อน
- `PATCH /api/groups/:groupId/sessions/:sessionId` ด้วย `{"contextWindow":8192}`; ส่ง `null` เพื่อให้ใช้ค่า Ollama เดิม
- `POST /api/groups/:groupId/sessions/:sessionId/handoff`: ตัวอย่างเมื่อแนบ Task

```json
{
  "confirmed": true,
  "expectedSourceUpdatedAt": "2026-12-02T15:00:00.000Z",
  "title": "ต่อจาก Session เดิม",
  "summary": "สรุปที่ผู้ใช้ตรวจทานแล้วก่อนเริ่ม Session ใหม่",
  "taskId": "00000000-0000-4000-8000-000000000000",
  "expectedTaskRevision": 4
}
```

ค่าของ `expectedSourceUpdatedAt`, `taskId` และ `expectedTaskRevision` ต้องมาจาก **API GET จริง ณ เวลาที่ส่งต่อ** ตัวอย่างนี้ใช้เพียงแสดงรูปแบบ ไม่ใช่ข้อมูล Task จริง; ถ้าไม่มี Task ให้ใช้ `taskId:null` และ `expectedTaskRevision:null` และต้องกรอก Summary

- `POST /api/groups/:groupId/sessions/:sessionId/chat` ของ Session ที่รับช่วงจะใช้ Task ที่เชื่อมไว้อัตโนมัติหาก body ไม่ระบุ `taskId`; **ไม่รันเอง** ต้องมีข้อความที่ผู้ใช้ส่งใหม่

## การทดสอบและข้อจำกัด

- Automated: `npm test`; `node tests/live-context-handoff-ui-smoke.js` (ต้องมี Chromium portable อยู่ใน Runtime/Browsers)
- ตรวจจริงผ่าน Ollama เพื่อยืนยัน `num_ctx` และ `prompt_eval_count` ในสภาพแวดล้อมจริงก่อนใช้งาน
- **ยังไม่รองรับ** Context tokenizer แบบแม่นยำต่อโมเดล, Auto Roll-over ตาม Threshold, Background Autonomous Agent, Model-limit Discovery ที่ได้รับการยืนยัน หรือ OS Sandbox; เหล่านี้เป็นงานใน Roadmap แยกต่างหาก

การย้ายโปรแกรม: Config, Data และโมดูล Context/Handoff เป็นส่วนของ Nori Portable ส่วน Ollama ยังคงเป็น External Service ไม่บรรจุไปกับ ZIP
