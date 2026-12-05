# Nori 0.3.0 — Agent Tool Discovery & Execution (Thai)

**สถานะ: เริ่มตั้งแต่ Nori 0.3.0; เพิ่ม Creative Apps Tool Calling ใน 0.6.0** — Nori เลือกเครื่องมือผ่าน Ollama Native Tool Calling และเชื่อมกับ Local Computer Plugin ได้ แต่ยัง **ไม่ใช่ Autonomous Agent เต็มรูปแบบ** ไม่มี Long-running Task Scheduler และยังไม่เชื่อม External OngoingUnderstanding แบบอัตโนมัติ

## วิธีใช้งาน

1. เริ่ม Ollama แยกจาก Nori และเปิด Nori ผ่าน `Start-Nori.cmd`
2. เปิดหน้าเว็บ `http://127.0.0.1:8787/` เลือก SessionGroup และ Session ที่ต้องการ
3. กด **Plugins → Local Computer** เพื่อดู `skill.md`, รายการ Metadata/Tool Schema (อ่านได้แม้ Disabled)
4. เมื่อต้องการให้ AI สั่งเครื่องมือได้ ให้เปิด Local Computer **เฉพาะ SessionGroup นั้น** และเลือก Permission:
   - **Ask Before Use** (ค่าเริ่มต้น): AI ค้นหาเครื่องมือและขอใช้ได้ แต่การ Execute แต่ละครั้งต้องกด **อนุญาตครั้งนี้** หรือ **ไม่อนุญาต** จากข้อความในแชท
   - **Allow All**: ต้องกดยอมรับความเสี่ยงตอนเปลี่ยนค่า เมื่อ Plugin Enabled แล้ว AI สามารถใช้ Tool ได้โดยไม่ต้องกดยืนยันทุกครั้ง (ยังมี Core Authorization, Revision Guard และ Audit)
5. ในช่องแชท เปิด checkbox **Tools**, เลือก Ollama Model ที่รองรับ Tool Calling แล้วส่งคำขอ เช่น `ตรวจสอบรายชื่อไฟล์ในโฟลเดอร์ Nori`
6. Nori ค้น Plugin จาก Description ก่อน แล้วอ่าน `skill.md` เมื่อพบ Plugin; สำหรับ Skill-only Plugins สามารถอ่าน `references/` หรือ `assets/` เฉพาะที่ประกาศใน Manifest ตามจำเป็น โดยไม่เรียก Tool; สำหรับ Plugin ที่มี Tool จึงค่อยค้น Schema เฉพาะที่เกี่ยวข้องก่อนเรียก ไม่ยัด 154 Tools เข้า Context ตั้งแต่ต้น
7. สำหรับ **Creative Apps** (Nori 0.6.0) เปิด Plugin ราย SessionGroup แล้วบอกตำแหน่งโปรแกรม/โฟลเดอร์โปรเจกต์ให้ AI ในแชทได้โดยตรง Nori ใช้ Tool `creative_set_program_location` ผ่าน Ask/Allow เช่นเดียวกับ Local Computer ดู [CREATIVE_APPS_TH.md](CREATIVE_APPS_TH.md)
8. ช่องแชทแสดงความคืบหน้า, คำขออนุญาต, ผล Tool และคำตอบท้ายสุด; รายการ Tools ที่ใช้จะแสดงประกอบข้อความ Assistant เมื่อเปิดแชทใหม่

ปิด checkbox **Tools** เพื่อใช้ Chat ปกติที่ไม่เรียก Tools (ยังคง Ollama Streaming แบบเดิม) และสามารถสลับ Model ได้ตลอด

## API ที่เพิ่ม

- `GET /api/groups/:gid/sessions/:sid/chat/pending` : อ่าน Pending Approval ใน Core ระหว่างที่โมเดลรอ
- `POST /api/groups/:gid/sessions/:sid/chat/approve` : `{"ticketId":"...","approved":true|false}` ต้องใช้ Ticket ของ Session ที่กำลังรอเท่านั้น
- `POST /api/groups/:gid/sessions/:sid/chat` : เพิ่ม `{"useTools":true|false}` (ค่าเริ่มต้นอ่านจากการตั้งค่า Session)
- `PATCH /api/groups/:gid/sessions/:sid` : กำหนด `useTools` เป็น boolean ได้

Streaming SSE ใน Tool-enabled Chat จะมี `agent_step`, `tool_proposed`, `tool_result`, `approval_required`, `approval_resolved`, `token`, `done` หรือ `error`. Agent ใช้ Ollama `/api/chat` แบบ structured Native Tool Calls ระหว่างการค้นหาความสามารถ และส่งคำตอบสุดท้ายทาง SSE. รุ่นนี้ **ยังไม่ Stream ทีละ Token ระหว่างทุก Tool-planning step**; Chat แบบ Tools Off ยังคง Token Streaming ปกติ

## ความปลอดภัยและสถานะถาวร

- Metadata, `skill.md` และ Tool Schema ดูได้เสมอ ไม่จำเป็นต้องเปิดสิทธิ์ Execute
- Execution ต้องผ่าน Plugin Enabled และ Tool Permission ของ SessionGroup โดยบังคับที่ Core, ไม่ใช่ UI เพียงอย่างเดียว
- Agent ต้องใช้ลำดับ Discover Plugin → Read Skill → Find Tool Schema ก่อน Use Tool; ไม่ยอมรับคำสั่ง Tool ที่ไม่ได้ค้นพบในรอบงาน
- Ask Before Use: เมื่อรออนุมัติจะบันทึก Checkpoint เป็น `pending_approval`, ใช้ Ticket อายุสองนาที, ช่วงรอใน Core จำกัดประมาณ 110 วินาที ไม่ยืนยันภายในเวลาที่กำหนดถือว่าไม่อนุญาต
- ขณะรอ Approval ปิด Browser หรือ Refresh ได้และกลับมาดู Pending ที่ Core ยังถืออยู่ได้ แต่ **การ Restart Nori Core จะยกเลิกการรอ** และทำเครื่องหมาย `interrupted`, **ไม่ Replay คำสั่งโดยอัตโนมัติ**
- เหตุการณ์ Agent บันทึกใน `Data/SessionGroups/<gid>/Sessions/<sid>/agent-events.jsonl` (ข้อมูลย่อไม่มี Arguments/Output) และ Tool Audit ของ Plugin แยกอยู่ใต้ `Data/SessionGroups/<gid>/Tools/audit.jsonl`
- ค่าเริ่มต้นของแชทให้ Agent ทำงานต่อโดยไม่กำหนดเพดานรอบต่อข้อความ และเลิกใช้เพดานเดิมที่จำกัดการเรียกเครื่องมือไว้ 5 ครั้งต่อข้อความ ผู้ใช้ตั้งเพดานรอบและเพดานเครื่องมือแยกกันจาก Workspace ได้ โดยทั้งคู่ตั้งต้นไม่จำกัด Core จำกัดความยาวผล Tool ที่ส่งเข้า Context และใช้เนื้อหา Skill/Tool เป็นข้อมูลประกอบ
- Nori ปัจจุบันเปิด API เฉพาะ localhost; ไม่มีการยืนยันตัวตน/OS Sandbox แท้จริง เครื่องมือประเภท Shell/Process/Service มีสิทธิ์กระทำงานระดับ Windows User; **ไม่ควรเปิด LAN/Internet และระวัง Allow All**
- Nori ไม่ย้ายหรือติดตั้ง Ollama เข้าไปด้วย; Ollama เป็นเพียง External Provider. Model ที่ไม่รองรับ Tool Calls อาจต้องปิด Tools แล้วสนทนาอย่างเดียว

## ส่งข้อความเพิ่มระหว่างทำงาน

พิมพ์ข้อความเพิ่มในแชทที่กำลังทำงาน เช่น “เพิ่มบรรณานุกรมด้วย” กดส่งเพื่อรวมรายละเอียดเข้ากับเป้าหมายและงานที่ยังเหลือ ผลจากเครื่องมือที่เรียกสำเร็จแล้วนำมาใช้ต่อได้ หากระบุให้เปลี่ยนเงื่อนไขบางข้อ Nori จะใช้เงื่อนไขใหม่เฉพาะส่วนที่เปลี่ยน เครื่องมือที่เริ่มเรียกแล้วจะส่งผลกลับก่อนที่ Nori จะตัดสินใจขั้นถัดไป

ปุ่มเดียวในช่องแชทส่งข้อความได้เมื่อช่องมีข้อความ และใช้หยุดรอบที่กำลังทำงานได้เมื่อช่องว่าง

## ความคิดของโมเดลในแชท

เปิด Thinking เป็น Auto หรือ On เพื่อให้แชทแสดงข้อความความคิดหรือสรุปที่ผู้ให้บริการส่งกลับมา ในแชทแบบสตรีมจะทยอยแสดงเมื่อได้รับข้อมูล รอบ Agent ของ Ollama แสดงความคิดตามสตรีมของโมเดล ผู้ให้บริการที่ส่งผลเป็นชุดจะแสดงเมื่อจบรอบ ส่วนนี้พับเปิดได้และบันทึกแยกจากคำตอบสูงสุด 30,000 ตัวอักษรต่อข้อความ โหมด Off ซ่อนความคิดสำหรับข้อความใหม่

## ข้อจำกัดที่ยังต้องพัฒนา

- ยังไม่รองรับ Agent ที่วิจัย/วางแผน/จัดคิวงานข้าม Session อัตโนมัติ และยังไม่เชื่อม External OngoingUnderstanding
- ผล Tool ในการสนทนาเก็บเฉพาะ Trace และ Audit (ไม่เก็บ Output/Arguments เต็มใน History), จึงยังไม่สามารถ Restore Tool Context ทั้งหมดเมื่อเริ่ม Session ใหม่
- การยืนยันสิทธิ์ผ่านหน้าเว็บไม่ใช่ Authentication สำหรับ Client ภายในเครื่อง; ควรทำ Authentication/OS isolation ก่อนเปิดใช้งาน Remote
- Native Tool Calling รองรับตามความสามารถจริงของแต่ละ Ollama Model; ไม่รับประกันว่าโมเดลเล็กจะเรียกเครื่องมือถูกทุกครั้ง
- Browser UI ยังไม่ได้ทดสอบการคลิกด้วยระบบ Browser Automation บนเครื่องจริงครบทุกหน้าจอ

## ผลทดสอบ

- Automated Unit / HTTP Integration: `npm test` (ทดสอบ Direct Chat, Permission, Auto Discovery, Ask Approve/Deny, Allow All, Durable Checkpoint Recovery)
- Real Ollama: `node tests/live-agent-smoke.js qwen3.5:4b` ใช้ Ollama Model จริงเพื่อค้น Plugin/Skill/Tool และสั่ง Fake **Read-only Tool Adapter** ในพื้นที่ทดสอบที่แยกออกจากไฟล์ผู้ใช้
- Real MCP: `node tests/local-computer-live-smoke.js` ตรวจ Local Computer Plugin 154 Tools และเรียก `list_directory` ผ่าน MCP จริง พร้อมตรวจข้อจำกัด Permission
- Real Ollama + Real MCP (End-to-End): `node tests/live-real-mcp-agent-smoke.js qwen3.5:4b` ใช้โมเดลจริงค้น Plugin/Skill/Tool แล้วเรียกสำเนา MCP Local Computer จริง โดย Test-only Broker จำกัดเครื่องมือเป็น `list_directory` ในโฟลเดอร์ Nori เท่านั้น; ตรวจพบ `README.md` สำเร็จ
- Portable: `Build-Portable.ps1`, `tests/portable-lifecycle-smoke.ps1`, `tests/portable-relocation-smoke.ps1`

**Source:** `src/core/agent.js`, `src/core/plugin-tools.js`, `src/core/ollama.js`, `src/server.js`, `web/app.js`.
