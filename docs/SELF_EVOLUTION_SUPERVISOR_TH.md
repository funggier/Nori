# Nori Self-Evolution: A/B Supervisor (Experimental)

อัปเดต 8 ธันวาคม 2026 | ฐาน Nori v0.31.0

## เป้าหมาย
ให้ Nori พัฒนา/ทดสอบซอร์สในสำเนา แล้วเปลี่ยน Runtime โดยมีการตรวจ Health Check และย้อนกลับเมื่อ Candidate ล้มเหลว โดยไม่ให้สอง Runtime เขียน Data กลางพร้อมกัน

## ผลที่ทำได้ในระยะต้นแบบ
- `scripts/self-evolution.mjs`: สำเนาโค้ดไปยัง `Development/SelfEvolution/<id>`, ไม่ยก `Data/`, `Config/Local.cmd`, `local-secrets` หรือ Git history ไป; เก็บ Vendor dependency ของ MCP ที่จำเป็น
- `scripts/self-evolution-supervisor.mjs`: ไลบรารีควบคุม Child Process จริงในสภาพแวดล้อมทดสอบที่กำหนดเอง; ใช้ `Slots/<name>/src/server.js`
- Health Check `/api/health` ต้องตอบ HTTP 200, `ok=true`, `instanceRoot` ตรงกับ Candidate และ `processId` ตรงกับ PID ของ Child จริง จึงนับว่าเริ่มได้
- สลับโดยหยุด Child เดิมก่อนเริ่ม Candidate, บันทึกสถานะผ่าน Atomic Write. Candidate ต้องมี `Verification/last-result.json` ที่ `success=true`.
- หาก Candidate ไม่ผ่าน Health Check, พยายามเรียก Child เดิมกลับมา; เก็บเหตุผลการล้มเหลวและผล Rollback
- ทดสอบด้วย Runtime ตัวอย่าง: A ทำงาน → B ทำงาน → C ล้มเหลว → B กลับมาทำงาน; ไม่ใช้พอร์ตจริงหรือ Data จริงของ Nori

## ข้อจำกัดสำคัญ — ยังไม่ใช่ Production
1. Controller เป็น **ไลบรารีใน Process ที่เรียก** ยังไม่มี Service/Supervisor ถาวรที่จัดการ Process ต่อได้หากตัว Manager เองขัดข้อง
2. การหยุด Process ในต้นแบบเป็นการหยุด Child โดยตรง ไม่ได้เชื่อมระบบ Drain/Checkpoint ของ Nori จึง **ห้าม** นำไปสลับ Nori ที่ผู้ใช้ทำงานอยู่
3. สถานะ `switching` หลัง Manager crash จะคงความไม่แน่ชัดและปฏิเสธการเริ่มอัตโนมัติ ไม่ควรสันนิษฐานว่า Runtime ก่อนหน้าได้หยุดแล้ว
4. ยังไม่มี Snapshot ฐานข้อมูลที่สอดคล้อง, transactional migration, rollback schema, process ownership หลัง restart, การพิสูจน์ตัวตนคำขอสลับ, หรือไฟล์ Release Manifest ที่ลงลายเซ็น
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
