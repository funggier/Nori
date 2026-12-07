# Nori Self-Evolution: A/B Supervisor (Experimental)

อัปเดต 8 ธันวาคม 2026 | ฐาน Nori v0.31.0

## เป้าหมาย
ให้ Nori พัฒนา/ทดสอบซอร์สในสำเนา แล้วเปลี่ยน Runtime โดยมีการตรวจ Health Check และย้อนกลับเมื่อ Candidate ล้มเหลว โดยไม่ให้สอง Runtime เขียน Data กลางพร้อมกัน

## ผลที่ทำได้ในระยะต้นแบบ
- `scripts/self-evolution.mjs`: สำเนาโค้ดไปยัง `Development/SelfEvolution/<id>`, ไม่ยก `Data/`, `Config/Local.cmd`, `local-secrets` หรือ Git history ไป; เก็บ Vendor dependency ของ MCP ที่จำเป็น
- `scripts/self-evolution-supervisor.mjs`: ไลบรารีควบคุม Child Process จริงในสภาพแวดล้อมทดสอบที่กำหนดเอง; ใช้ `Slots/<name>/src/server.js`
- Health Check `/api/health` ต้องตอบ HTTP 200, `ok=true`, `instanceRoot` ตรงกับ Candidate และ `processId` ตรงกับ PID ของ Child จริง จึงนับว่าเริ่มได้
- สลับโดยหยุด Child เดิมก่อนเริ่ม Candidate, บันทึกสถานะผ่าน Atomic Write. Candidate ต้องมี `Verification/last-result.json` ที่ `success=true`.
- หลังปิด Core เดิม Supervisor ถือ Controller Lock และสร้างสำเนา Data ที่ตรวจความสมบูรณ์ไว้ให้ Candidate ถ้า Candidate เปิดไม่สำเร็จ จะหยุด Candidate คืน Data ต้นฉบับ แล้วจึงเปิด Core เดิม หากคืน Data ไม่สำเร็จ จะคงสถานะที่ต้องตรวจสอบไว้ใน Manager
- ทดสอบด้วย Runtime ตัวอย่าง: A ทำงาน → B ทำงาน → C ล้มเหลว → B กลับมาทำงาน; ไม่ใช้พอร์ตจริงหรือ Data จริงของ Nori

## ข้อจำกัดสำคัญ — ยังไม่ใช่ Production
1. Controller เป็น **ไลบรารีใน Process ที่เรียก** ยังไม่มี Service/Supervisor ถาวรที่จัดการ Process ต่อได้หากตัว Manager เองขัดข้อง
2. การสลับ Core จำกัดอยู่ในพื้นที่ทดลองและใช้ Task Tool receipts เป็นเงื่อนไขก่อนสลับ การนำไปใช้จริงต้องตรวจผล Tool นอก Task และทดสอบ Migration กับ Rollback บนข้อมูลสำรองก่อน
3. สถานะ `switching` หลัง Manager crash จะคงความไม่แน่ชัดและปฏิเสธการเริ่มอัตโนมัติ ไม่ควรสันนิษฐานว่า Runtime ก่อนหน้าได้หยุดแล้ว
4. งานที่เหลือครอบคลุม Snapshot สำหรับการสลับ Runtime จริง, Data Migration และ Schema Rollback, การยืนยันเจ้าของ Process หลัง restart และการตรวจ Release Manifest
5. Health Check ผ่าน ≠ การทดสอบ Agent/MCP/Ollama/Browser ครบ ระบบต้องทดสอบ End-to-End ก่อนประกาศว่า Promotion สำเร็จจริง
6. ต้นแบบบังคับ Trusted Agent และ Full Machine Access เป็น `false` ใน Child ทดสอบเพื่อป้องกันการสั่งงานระบบจริงโดยไม่ได้ตั้งใจ
7. สถานะของ User Data ต้องมี Writer เดียว; ไม่คัดลอกข้อมูลจริงไปให้ Candidate ทดสอบโดยตรง

## แผน P3 ต่อจากนี้
- สร้าง Manager Process แบบ portable relocatable อยู่เหนือ A/B Slots, พร้อม single-instance lock, IPC ที่ยืนยันว่าเป็นคำสั่งจากผู้ใช้จริง
- ผูกกับ Nori Lifecycle/SessionGroup: checkpoint, drain tool calls, record uncertain in-flight side effects, stop accepting new writes
- Data Snapshot ที่ตรวจ hash + versioned migrations; ก่อนเปลี่ยนต้องทดสอบ Candidate กับ Snapshot ที่ไม่ใช่ Data จริง
- Staged Release Manifest และ Health Gate (UI, Plugin catalogue, Node, database, Ollama adapter, session resume)
- Atomic activation + crash recovery หลัง Supervisor เองหยุด, Rollback ที่ไม่ replay Tool side effects
- ทดสอบบนสำเนา Portable เต็มที่ย้ายโฟลเดอร์ได้ ก่อนเปิดใช้งานผ่านแชท

## ชุดทดสอบ
- `node --test tests/self-evolution.test.js`
- `node --test tests/self-evolution-supervisor.test.js`
- `node --test tests/trusted-autonomy.test.js`
- `npm test` สำหรับ Regression Suite ทั้งระบบ

อ้างอิงแผนหลัก `docs/SELF_EVOLUTION_PLAN_TH.md`.
## ความคืบหน้า P3 เพิ่มเติม — 8 ธันวาคม 2026
- **Controller lease:** `scripts/self-evolution-supervisor.mjs` ใช้ `Manager/controller.lock/` แบบสร้าง Directory แย่งกันไม่ได้ พร้อม Token เจ้าของภายใน. Controller อื่นที่ไม่มี Lease ไม่สามารถล้าง State หรือหยุด Core เจ้าของเดิมได้
- **Crash-safe inspection (fail closed):** `inspectRecovery()` อ่าน State + เจ้าของ Lock ที่บันทึกไว้ แต่ **ไม่เข้ายึด Runtime อัตโนมัติ** และไม่สมมติว่า PID ที่มีใน JSON ยังเป็น Process เดิม; หาก State ค้าง / Lock หลงเหลือต้องตรวจ Process จริงและ Tool ที่อาจทำงานค้างก่อนแก้สถานะ
- **Experimental process Manager:** `scripts/self-evolution-manager.mjs` ทำงานคนละ Process กับ Core และรับเฉพาะ `status`, `start`, `promote`, `stop-core` ผ่าน Local IPC (Windows named pipe/Unix socket) และ Random Token ภายในโฟลเดอร์ Manager. คำสั่งถูก serialize ไม่แข่งกัน
- **Offline Data backup:** เรียก `await snapshotOfflineData({root,id})` เมื่อ Supervisor หยุด สคริปต์ถือ Controller Lock ตลอดการสำรองและรวมธุรกรรม SQLite ที่ commit แล้วจาก WAL เข้าไฟล์ฐานข้อมูลสำรอง Manifest รุ่น 2 บันทึก SHA-256 ขนาด รายชื่อไฟล์ และค่า SQLite `user_version` กับ `application_id` เปิดตรวจ Integrity ตอนสำรองและตอน Restore ไป `Development/RestoreVerification/<id>/` ยังอ่าน Manifest รุ่น 1 ได้ เก็บ Backup เป็นข้อมูลส่วนตัวเพราะอาจมี Credential
- **บังคับพื้นที่ทดลอง:** Manager, Supervisor และ Backup ในระยะนี้ปฏิเสธ Root ที่ไม่มี `Manager/experimental-manager.marker` อย่างชัดเจน ห้ามนำมาชี้ไปที่โฟลเดอร์ Portable ที่กำลังใช้งาน
- **Portable privacy:** ปรับ `.gitignore` และ Builder แบบ Overlay ไม่ให้นำ `Manager/`, `Backups/`, `Development/` เข้า Git/ZIP รวมถึงตรวจป้องกันใน staging และ archive
- **การทดสอบ:** `node --test tests/self-evolution*.test.js` ผ่าน 9/9; ครอบคลุม Manager คนละ Process, IPC Token, A/B, failed candidate rollback, stale lock, failed snapshot integrity และการทดลอง Restore สำเนา

### ข้อจำกัดสำคัญที่ยังเหลือ
1. Manager ที่ทำงานแยก Core ยังไม่ใช่ Windows service/watchdog ที่กลับมาทำงานเองหลัง Manager crash หรือ OS reboot; stale lock จะหยุดการ takeover อัตโนมัติ (ปลอดภัยกว่าการรัน Tool ซ้ำ แต่ยังไม่ใช่ Recovery สมบูรณ์)
2. การยืนยันตัวตน IPC ของต้นแบบอาศัย Token ในโฟลเดอร์ Manager; **ยังไม่ได้พิสูจน์ว่า Windows ACL ป้องกันการอ่าน Token จากบัญชีอื่น** จึงห้ามถือว่าเป็น Secure Production IPC
3. Offline Snapshot รองรับ WAL ที่ยังอยู่หลังหยุด Supervisor การสลับจริงยังต้องประสานการหยุดเขียนกับผู้ถือ Data lease และผ่าน Migration Gate
4. ยังไม่รองรับ resume Agent Task หลังสลับ Runtime; Tool ที่อาจมี Side Effect ต้องยืนยันสถานะจริงก่อนดำเนินการต่อ ห้าม Replay แบบสุ่ม
5. ยังไม่ได้ทดสอบ Build Portable เต็ม, Runtime Migration, Windows Service recovery และ Release/Live deployment

แผนลำดับถัดไป: ทำ Manager Watchdog/Lease Recovery ที่ตรวจ Process Identity จาก OS, Durable Tool Outcome/Checkpoint และ Data Migration Version พร้อม SQLite Integrity, แล้วจึง Full Portable E2E ก่อนสลับระบบจริง

## P3 — Core Quiesce และ Parent-Child IPC (8 ธันวาคม 2026)

- `src/core/upgrade-quiesce.js` เปิดสถานะ `accepting → draining` โดยปิดรับ API mutation ใหม่ **ก่อน** เริ่มอ่าน Body/ทำ Side Effect. คำสั่ง Stop ที่ใช้ยกเลิกแชทที่กำลังทำงานยังสามารถส่งผ่านได้ และคำขอที่ถูกปฏิเสธตอบ HTTP 503 / Retry-After
- ติดตาม mutation request จน handler ทำงานเสร็จแม้ client ตัดการเชื่อมต่อ นับ Agent Chat, Chat Ticket, คำขออนุมัติ, Model Planning, Memory, Automatic Rollover, Group Continuity, Process Observer ที่กำลังทำงาน และการบันทึก Task ตอนเริ่ม Core
- `src/core/upgrade-ipc.js` เปิด Private IPC **เฉพาะเมื่อ Core ถูก Manager เรียกเป็น Child พร้อม internal launch flag**. ไม่มี Public HTTP Endpoint สำหรับเริ่มอัปเกรดหรือควบคุมการสลับ Nori
- `scripts/self-evolution-supervisor.mjs` ขอ Drain จาก Core ตัวเก่าผ่าน Node IPC แล้วรอคำตอบ. หากไม่ตอบ/Timeout/รายงานว่ายังมีงานค้าง จะไม่หยุด Core เดิมและไม่สลับไป Candidate และพยายามคืนสถานะรับงานของ Core เดิม
- ทดสอบทั้ง Supervisor ที่มี Child จำลอง และ **สำเนา Nori Core จริงสองชุด**: เริ่มชุด A, ยืนยัน Root+PID, ขอ Quiesce ผ่าน IPC, สลับไป B, ยืนยัน Root+PID ของ B โดยใช้ Data ทดสอบแยกจากเครื่องที่ใช้งานจริง
- เมื่อไม่มีงานใน Core ที่กำลังทำอยู่ ระบบจะอ่าน Task receipts ทุก SessionGroup หากพบ Tool ที่ dispatch ค้าง ผลยังไม่ชัดเจน หรือเคยปิดการตรวจโดยยังไม่ยืนยัน Supervisor จะคืนสถานะรับงานให้ Core เดิม สามารถยืนยันผลด้วย Task reconciliation API เดิมแล้วลองสลับอีกครั้ง

### ความเสี่ยงที่ยังไม่ได้ปิด
- ยังต้องตรวจผล Tool ที่เรียกผ่านเส้นทางนอก Task และ Process ที่อยู่ต่อหลังคืนผลว่าเริ่มสำเร็จ สถานะ `snapshotCertified` และ `productionSwitchCertified` ยังรายงาน `false`
- ทดสอบคืน Data ต้นฉบับแล้วในพื้นที่ทดลองด้วย Candidate ที่เปลี่ยน SQLite Schema แล้วล้มเหลว การใช้งานจริงยังต้องมีนโยบาย Data Schema compatibility และการกู้สถานะเมื่อ Manager หยุดระหว่างย้ายโฟลเดอร์
- Manager ยังไม่สามารถกู้คืนสถานะอัตโนมัติหลัง Process crash / Windows reboot และยังไม่ได้ตรวจ ACL ของ Windows named pipe/token สำหรับ Production
- ยังไม่ได้ทดสอบ Full-Portable Relocation, โยก SessionGroup พร้อม Durable Ticket ที่กำลังทำงาน, หรืออัปเกรดตัว Portable จริง

รายการทดสอบเพิ่ม: `tests/upgrade-quiesce.test.js`, `tests/upgrade-ipc.test.js`, `tests/self-evolution-real-core.test.js`, และกรณีไม่ตอบ Drain / Busy ใน `tests/self-evolution-supervisor.test.js`.
