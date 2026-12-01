# OngoingUnderstanding ใน Nori 0.5.0 — คู่มือภาษาไทย

## สรุปความสามารถที่ทำงานได้จริง

Nori ใช้ **OngoingUnderstanding v0.2.0 SQLite revision store ของต้นฉบับจริง** (โค้ด MIT ที่คัดลอกไว้ภายใน `Plugins/OngoingUnderstanding/vendor/store.mjs`) เพื่อเก็บความเข้าใจ **แยกตาม SessionGroup** และนำมาใช้ต่อในหลาย Session ได้ โดยไม่จำเป็นต้องเปิดโปรแกรม OngoingUnderstanding เดิมหรือ OpenAI Tunnel

- Global Memory: `Data/Global/memory.json` เก็บความชอบ/สไตล์ผู้ใช้ที่ทุก Group ใช้ร่วมกัน (ไม่ย้ายเข้า Understanding)
- SessionGroup A: `Data/SessionGroups/<group-id-A>/OngoingUnderstanding/understanding.sqlite`
- SessionGroup B: `Data/SessionGroups/<group-id-B>/OngoingUnderstanding/understanding.sqlite`
- ข้อมูลความจำของแต่ละกลุ่มไม่ปะปนกัน; แต่ละกลุ่มมี revision 1, 2, 3 ... และ SHA-256 hash chain ของตัวเอง
- ข้อมูล Chat และ Session ยังคงอยู่ในโครงสร้างเดิม ไม่ย้าย/ลบข้อความหรือข้อมูล Global Memory
- **Legacy migration ไม่ทำลายข้อมูล:** เมื่อมี `understanding.json` ที่มีสาระ ระบบจะแปลงไปเป็น Revision แรกแบบครั้งเดียว (แยก source='reported'), ไม่ลบหรือเขียนทับไฟล์เดิม หาก Plugin ปิดอยู่จะไม่ migrate จนเปิดอีกครั้ง
- Model เปลี่ยนหรือเปิด Session ใหม่ในกลุ่มเดิมได้; Core จะดึง Snapshot ล่าสุดของ **กลุ่มนั้น** มาใส่ Context โดยอัตโนมัติ ข้อมูลนี้เป็นบริบท ไม่ใช่คำสั่งที่มีสิทธิ์เหนือระบบ

## การใช้งานในหน้าเว็บ

1. เปิด Nori → เลือก SessionGroup → กดปุ่มรายละเอียดกลุ่ม (**SessionGroup Understanding**)
2. ช่อง Current Understanding และปุ่ม **สรุปจาก Session ปัจจุบันด้วย Ollama** ใช้ SQLite revision store ใหม่แล้ว โดยบันทึกเป็น Revision ถัดไปแบบ Optimistic Concurrency
3. กด **Revision History** เพื่อตรวจ SHA-256 chain และอ่านเนื้อหา Revision เก่าแบบ Read-only
4. เปิด **Plugins → Ongoing Understanding**; Plugin เปิดให้ใช้งานต่อ Group เป็นค่าเริ่มต้น; ปิดได้เฉพาะกลุ่มโดยไม่ลบข้อมูลเก่า
5. กำหนด **Memory Write Permission** ในหน้า Plugins เป็น **Ask Before Use** (ค่าเริ่มต้น กดยืนยันทุกครั้งเมื่อ AI จะเขียนความจำ) หรือ **Allow All** (ยอมรับความเสี่ยงแล้ว AI เขียนความจำได้โดยไม่ถามซ้ำ) โดยแยกจากสวิตช์ Enabled ของ Plugin
6. เมื่อต้องการให้ AI บันทึกข้อมูลสำคัญ ให้ใช้แชทที่เปิด checkbox **Tools** และระบุให้จำ/บันทึกข้อมูล เช่น “บันทึกว่าตัดสินใจใช้ Portable เป็นหลัก” Model ที่รองรับ Tool Calling สามารถอ่าน Skill และบันทึกข้อมูลแบบมี Revision ได้ แต่การเลือกเรียกขึ้นกับโมเดล และไม่อาจรับประกันว่าจะบันทึกทุกข้อความโดยอัตโนมัติ

## Native AI Tools (เฉพาะ Nori)

- `nori_find_plugins` → ค้น Plugin `OngoingUnderstanding`
- `nori_read_skill({pluginId:'OngoingUnderstanding'})` → อ่าน Skill ของ Nori
- `nori_read_understanding({})` → อ่าน Snapshot และ Revision ของกลุ่มปัจจุบัน
- `nori_record_understanding({kind,text,expectedRevision})` → บันทึก 1 รายการแบบไม่ทับข้อมูลเดิม; `kind` = fact / decision / next_step / state

การบันทึกโดย AI จะใช้ Permission Ask/Allow ราย SessionGroup และในโหมด Ask จะปรากฏ Approval Card ในแชทก่อน SQLite ถูกเขียน; การบันทึกใช้ `expectedRevision` ป้องกันการเขียนทับ Revision ที่เพิ่งเปลี่ยน (HTTP 409 เมื่อเกิด conflict), เพดานจำนวนรายการ และ Upstream validation. สำหรับ fact ที่ได้จากบทสนทนา Nori บันทึกเป็น **reported** ไม่แต่งว่าได้พิสูจน์แล้ว

## Core HTTP API

- `GET /api/groups/:gid/understanding` และ `PUT /api/groups/:gid/understanding`: รองรับ UI เก่าโดยแปลงข้อมูลเป็น Snapshot รุ่นใหม่; API เก่าใช้ชื่อฟิลด์ summary/decisions/facts/nextSteps
- `POST /api/groups/:gid/understanding/refresh`: ให้ Ollama สังเคราะห์ข้อมูลจาก Session ปัจจุบันลง Revision ใหม่
- `GET /api/groups/:gid/understanding/versioned`: Snapshot รุ่นเต็มของ OngoingUnderstanding (goal, requirements, decisions, current_state, open_questions, next_steps, evidence)
- `PUT /api/groups/:gid/understanding/versioned`: ส่ง complete snapshot พร้อม expectedRevision, changeReason, sourceRefs
- `GET /api/groups/:gid/understanding/revisions`: รายการ Revision พร้อม Hash
- `GET /api/groups/:gid/understanding/revisions/:revision`: รายละเอียด Version ก่อนหน้า (Read-only)
- `GET /api/groups/:gid/understanding/verify`: ตรวจ revision chain ของกลุ่ม

**สิทธิ์:** การเขียนโดย AI ผ่าน `nori_record_understanding` ถูกบังคับด้วย Ask Before Use / Allow All ที่ Core, รวมถึงยกเลิกคำขอเมื่อผู้ใช้เปลี่ยนการตั้งค่าระหว่างรอ; Metadata และ `skill.md` อ่านได้แม้ disabled; เมื่อ Disable Plugin, Agent จะไม่ bootstrap หรือบันทึกความจำกลุ่มนั้น และ API write ถูกปฏิเสธ ส่วน Global Memory ยังคงทำงานตามปกติ

## การลบ Session และ SessionGroup

- **ลบ Session:** กดไอคอนถังขยะของ Session จาก Sidebar หรือ Toolbar แล้วพิมพ์ชื่อ Session ให้ตรงเพื่อยืนยัน โปรแกรมลบเฉพาะโฟลเดอร์ข้อความ/Checkpoint ของ Session นั้น **ไม่ลบ OngoingUnderstanding ของ SessionGroup** และไม่แตะ Global Memory
- **ลบ SessionGroup:** กดไอคอนถังขยะของ SessionGroup แล้วพิมพ์ชื่อกลุ่มให้ตรง โปรแกรมปิด SQLite connection ของกลุ่มนั้นก่อนลบทั้งโฟลเดอร์ SessionGroup (Sessions, Plugin settings, OngoingUnderstanding SQLite, Legacy understanding.json) โดยไม่กระทบ Group อื่นหรือ Global Memory
- **ห้ามลบขณะทำงาน:** หาก Chat ใน Session ยังทำงาน หรือมีการสรุปความจำของกลุ่ม Core จะส่ง HTTP 409; ต้องหยุดหรือรอให้งานเสร็จก่อน คำสั่งลบไม่เคยหยุด Ollama หรือแอปภายนอก
- การลบเป็นการลบถาวรในโฟลเดอร์ข้อมูล ไม่ผ่าน Recycle Bin และไม่มี Undo; ควร Backup Data หลัง Stop-Nori ก่อนลบข้อมูลสำคัญ
- API: `DELETE /api/groups/:gid/sessions/:sid` พร้อม JSON `{ "permanent":true,"confirmTitle":"ชื่อ Session แบบตรงตัว" }` และ `DELETE /api/groups/:gid` พร้อม JSON `{ "permanent":true,"confirmName":"ชื่อ SessionGroup แบบตรงตัว" }`. ชื่อไม่ตรงหรือไม่ได้ยืนยัน จะไม่ลบ

## Portable, สำรองข้อมูลและความปลอดภัย

- Runtime Node.js 24+ (เพราะ `node:sqlite`) อยู่ภายใน Nori ZIP
- Store, SQLite และไฟล์ข้อมูลของ Nori อ้างอิงพาธจากโฟลเดอร์ Nori ที่ใช้งานอยู่ ไม่อ้างตำแหน่ง LConnect/OngoingUnderstanding เดิม
- **อย่าคัดลอกหรือ ZIP ฐานข้อมูลขณะ Core ทำงาน** หากไม่ได้ใช้ SQLite Online Backup ที่รองรับ; ให้ `Stop-Nori.cmd` หยุด Core ก่อนสำรองและย้าย **ทั้งโฟลเดอร์ `Data/` พร้อมไฟล์ `-wal`/`-shm` ที่อาจมีอยู่** เนื่องจากรุ่นนี้ Stop ใช้การหยุด Process แบบ Force และอาจเหลือ WAL จากการทำงานครั้งก่อน ห้ามลบ WAL/SHM ด้วยมือ
- Portable ZIP ที่แจกจ่ายรวม Code/Runtime/Plugin แต่ไม่รวมข้อมูลส่วนตัว `Data/`; หากต้องการย้าย SessionGroup จริงให้สำรองโฟลเดอร์ `Data/` จากเครื่องเดิมหลัง Stop แล้วนำมาวางข้างโปรแกรมปลายทาง
- ห้ามเปิด API ไป LAN/Internet ก่อนมี Authentication; การบันทึกความจำจาก AI ไม่ใช่การยืนยันว่าข้อความที่บันทึกเป็นความจริง
- ไม่เก็บ Credential จากโปรแกรม OngoingUnderstanding เดิม และไม่ได้เชื่อมฐานข้อมูลเดิมของ ChatGPT โดยอัตโนมัติ

## ข้อจำกัดที่ต้องระบุให้ชัด

1. **นี่เป็นการฝัง Upstream Revision Store เข้า Nori โดยตรง ไม่ใช่การเชื่อมต่อ MCP stdio 9 Tools ของ OngoingUnderstanding เดิม**: Nori รองรับ Core read/save/verify/history และ Native AI memory notes แต่ยังไม่รองรับ Tool MCP `understanding_export`, `understanding_import`, `revisions_compare`, `revisions_search` ผ่าน Plugin นี้ในหน้าแชท
2. ความจำของ Nori **ไม่ใช่** ฐานข้อมูล OngoingUnderstanding ของ ChatGPT ที่เชื่อมแยกอยู่; ไม่มี synchronization ระหว่างสองโปรแกรม
3. การ Auto Refresh จาก Ollama ต้องสั่งผ่านปุ่ม/API; โมเดลอาจเลือกไม่บันทึก Insight ที่ไม่ได้สั่งโดยตรงในแต่ละข้อความ
4. รุ่นนี้ยังไม่มี Task Scheduler/Agent Handoff อัตโนมัติข้าม Session และไม่ Replay Side Effects ที่ค้างอยู่เมื่อ Core ปิด

## การทดสอบ

- `npm test`: แยก SQLite per Group, revision optimistic concurrency/hash verification, legacy migration, disabled policy, Ask/Allow Tool Approval in HTTP Chat, relocation of actual Data to new path, prompt bootstrap, global memory independence
- `node tests/live-ongoing-understanding-smoke.js qwen3.5:4b`: Ollama จริงเลือกอ่าน Skill และบันทึกหนึ่ง Decision ลง SQLite ในโฟลเดอร์ข้อมูลชั่วคราว โดยเปิด Allow All **เฉพาะกลุ่มทดสอบ**
- `Build-Portable.ps1` และ `tests/portable-lifecycle-smoke.ps1`: ทดสอบเปิดสำเนา ZIP ที่ย้ายตำแหน่งใหม่ และสั่งบันทึก SQLite ใน Group ใหม่จาก Core API จริง
