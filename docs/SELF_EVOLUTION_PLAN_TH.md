# Nori Self-Evolution — แผนพัฒนาและบันทึกการตรวจสอบ

อัปเดตสถานะ: 2026-12-08 | ฐานก่อนเริ่ม: Nori v0.31.0, branch main, commit 545dc2e0e23d3ae4eb795e665233d1bf192e882e (working tree clean)
เจ้าของเป้าหมาย: ผู้ใช้ผ่านบทสนทนา | สถานะ: P1-P2 ผ่านการทดสอบพื้นฐาน, P3 ทำงานกับสำเนาจริงในสภาพแวดล้อมทดลอง, P4 ยังพัฒนาต่อ

## สถานะงานจริงล่าสุด — 8 ธันวาคม 2026
- P1: ตั้งค่า Trusted Agent ผ่าน `NORI_TRUSTED_AGENT=1` และ Full Machine Access ผ่าน `NORI_LOCAL_COMPUTER_FULL_ACCESS`; คงค่า opt-out ระดับ SessionGroup ได้และตรวจสิทธิ์ Windows จริงด้วย Unit Test
- P2: สร้างสำเนาซอร์สใน `Development/SelfEvolution/` โดยไม่ยกข้อมูลจริงหรือ Credential; ชุดสำเนาจริง `nori-p2-fixed-20261207` ผ่าน Syntax และ Automated Tests ที่เลือก 7/7
- P3: ทดสอบ Manager Process + Local IPC Token + Controller Lock, Offline Snapshot SHA-256, และ **Core Quiesce ผ่าน private parent-child IPC**; ทดสอบ A→B กับสำเนา Nori Core จริงพร้อมตรวจ PID/Root สำเร็จในพื้นที่ทดลองแล้ว. Supervisor ปฏิเสธการสลับเมื่อ Core ยังมีงานค้างหรือไม่ตอบ Drain. ยัง **ไม่ใช่ระบบสลับ Nori Portable ที่ใช้งานจริง**; ยังขาด Global Tool Reconciliation, WAL-consistent Snapshot/Migration และ Manager Watchdog หลัง Crash
- P4: เพิ่ม Skill และ Agent Prompt สำหรับการสั่งงาน/การอนุมัติผ่านบทสนทนา; ยังต้องทดสอบ Intent/Delegation เป็นระบบ และเพิ่ม Tool Creation ให้ใช้จริง
- ทดสอบล่าสุด: `npm test` 229/229 ผ่าน (Exit Code 0), รวม Parent-Child IPC, Core Quiesce, การปฏิเสธเมื่อ Drain ไม่สำเร็จ และสลับ **สำเนา Nori Core จริงสองชุด**; การ Build Portable เต็มและ Live Deployment ยังไม่อยู่ในผลทดสอบนี้
- เพิ่ม Test helper สำหรับ TCP Port ช่วงที่ Node.js Fetch ใช้ได้ เพราะ Windows เครื่องทดสอบตั้ง Dynamic Port Range จาก 1024 และพอร์ตบางหมายเลขถูก Fetch บล็อก
- ขั้นตอนถัดไป: เพิ่ม Manager Watchdog และ recovery หลัง OS reboot, ตรวจ OS process identity/IPC ACL, Tool outcome reconciliation สำหรับคำสั่งที่มี Side Effect, SQLite/WAL transactional snapshot/rollback, versioned migration, Full Portable E2E และ retry-safe continuation ก่อน live promotion

## เป้าหมาย
Nori เป็น Autonomous Agent แบบ model-agnostic ที่ใช้ Local Computer / Creative Apps / WebAccess / MCP ได้ตามสิทธิ์ของบัญชี Windows และปรับปรุงซอร์ส, Plugin, Script, GUI, Runtime ของตัวเองได้ โดยไม่ต้องบังคับกระบวนการอนุมัติแบบฟอร์ม ผู้ใช้สั่ง/พัก/หยุด/ยืนยันผ่านแชทธรรมชาติได้ รวมถึงมอบหมายรายละเอียดงานผ่านไฟล์ที่ผู้ใช้ระบุ เช่น "ทำตามเอกสารนี้เลย"

หลักการ: Capability First; Human-directed, AI-executed, Conversation-governed; reversible deployment; evidence before claiming completion.

## ผลตรวจจริง ณ 2026-12-07
- v0.31.0 และ Repository main สะอาดก่อนเริ่ม; มี 110+ automated/interactive test files
- Plugins/LocalComputer/vendor/nori-client.mjs บังคับ LCONNECT_FULL_MACHINE_ACCESS=false แม้ LConnect upstream รองรับสิทธิ์ทั้งเครื่อง
- Local Computer MCP copied runtime ของ LConnect 1.3.2, Creative Apps มี VGate gateway 0.1.5; Creative Apps editor MCP ต้องมี bridge/program ภายนอก
- Store ปัจจุบันเปิด OngoingUnderstanding/EpiWeave ด้วย Allow All เริ่มต้น; Local Computer, Creative Apps และ WebAccess ยังไม่เปิดเป็นค่าเริ่มต้น
- Build-Portable.ps1 รวมโค้ด Plugin, Chromium, SearXNG และ Node.js ไปเป็น Portable; Data/Config secrets ไม่รวมใน release
- บันทึกการกระทำ/Task มี crash recovery บางส่วน แต่ restart ระหว่าง Tool dispatch อาจให้ผลลัพธ์ไม่แน่ชัด ต้องตรวจสอบก่อนทำซ้ำ
- ยังไม่มี Supervisor สำหรับ slot switch / health-gate / rollback ที่สมบูรณ์

## ขอบเขตและนิยาม
- **Full Machine Access** หมายถึงเข้าถึงไฟล์/คำสั่งตามสิทธิ์ของ Windows account ที่รัน Nori; ไม่ใช่ bypass UAC, kernel ACL หรือสิทธิ์แอปภายนอก
- **Allow All** หมายถึงอนุญาต Tool ที่เปิดใน SessionGroup สำหรับการกระทำในขอบเขตเป้าหมายที่ผู้ใช้มอบหมาย ไม่ใช่อนุญาตให้ข้อมูลจากเว็บหรือไฟล์ภายนอกสั่งเปลี่ยนเป้าหมายหรือส่ง secret ออกโดยพลการ
- **User-delegated input**: การพิมพ์ "ทำตามไฟล์นี้" ใช้เอกสารเป็นข้อกำหนดงาน; ข้อความแทรกที่พยายามเปลี่ยนอำนาจการสั่งงานไม่เทียบเท่าข้อความผู้ใช้
- **Sensitive actions**: ถ้าพบการส่ง credential, การทำลายข้อมูลที่ย้อนกลับไม่ได้, หรือการกระทำที่ผิดปกตินอกเป้าหมาย ให้ถามสั้น ๆ ในแชทและผูกคำตอบกับการกระทำ/ปลายทางที่เฉพาะเจาะจง
- **Trusted autonomy**: เปิดใช้แบบชัดเจนและยกเลิกได้; เก็บ setting ต่อ SessionGroup, ไม่ซ่อนการเปลี่ยนสิทธิ์ และยังแสดงการแก้ไขที่เกิดขึ้น
- **Portable**: ไฟล์ที่ Nori ควบคุมต้องอยู่ใต้ Nori root; พาธภายนอกสำหรับ Editor/Ollama ถือเป็น dependency เฉพาะเครื่องและต้องตรวจพบก่อนใช้

## P1 — แก้ช่องว่างเครื่องมือ/สิทธิ์ [โค้ดและทดสอบเฉพาะส่วนผ่าน; ยังไม่ deploy live]
1. แยก config โหมด Full Machine Access ของ Local Computer ออกจากค่าที่ hardcode; ให้ปรับจาก Config ได้และค่า default สำหรับการติดตั้งที่ได้รับอนุญาตสอดคล้องกับความต้องการผู้ใช้
2. เพิ่มแบบทดสอบสิทธิ์อ่านไฟล์นอก Nori ทั้งสองโหมด และยืนยัน Tool list/PowerShell
3. จัดทำคำอธิบายสิทธิ์ Local Computer, Creative Apps, WebAccess และการตั้งค่า Allow All ให้ตรงกับการทำงานจริง
4. ตั้งเป้าให้งานที่ได้รับอนุญาตไม่ต้องถูกบังคับให้ขออนุมัติทุกคำสั่ง; รักษาการหยุด/พัก/เปลี่ยนทิศทางผ่านแชท
Acceptance: ใช้ PowerShell, File, Git, Process นอก root ได้เมื่อเปิด trusted mode; เมื่อปิดต้องถูกจำกัดจริง; regression tests ผ่าน

## P2 — Isolated Self-Development Workspace [สำเนาซอร์สจริงและการ Verify ผ่าน; ยังไม่รันครบทุก Integration]
1. เพิ่มเครื่องมือ prepare workspace: clone หรือ copy ซอร์ส + dependency โดยไม่คัดลอก Data ส่วนตัว/secret/log ขึ้นพื้นที่ทดลอง
2. บันทึก base commit, manifest และ exclusion rules; คัดลอกเฉพาะส่วนที่ต้องทดสอบ ลดโอกาสแก้ผิด copy
3. แยก port, Data, Config ทดสอบจากระบบจริง และล็อกไม่ให้สอง instance เขียน Data กลางพร้อมกัน
4. AI ดำเนินการแก้ code/Plugin ใน workspace นั้น, เรียก tests/build และเก็บ test evidence ลงไฟล์
Acceptance: เตรียมสำเนาที่รันการทดสอบได้; การลบ/แก้สำเนาไม่กระทบ Data กับ runtime หลัก; ทดสอบ relocation

## P3 — A/B Runtime, Supervisor, Rollback [ต้นแบบ Process A/B + Health Gate + Rollback ผ่าน; Production ยังค้าง]
1. สร้าง Manager/Launcher ที่อยู่นอก Core; ทำงานภายใน portable root และไม่พึ่ง process ที่กำลังถูกอัปเกรด
2. Slots/A และ Slots/B มี bundle ที่ผ่าน build; โฟลเดอร์ Data จริงเป็น volume กลางโดยมีผู้เขียนเพียงหนึ่ง
3. ขั้นตอน promotion: checkpoint งาน, หยุดรับ Tool ใหม่, ตรวจ in-flight effects, สำรอง Data/Schema, ปิด instance เดิม, เริ่ม Candidate, health check, ตัดสินใจ success/rollback
4. ใช้ version-aware Data migration: snapshot + verify และ downgrade guard ไม่ให้ schema รุ่นใหม่ทำให้รุ่นเก่าอ่านไม่ได้
5. คงค่าพาธแบบ relative เพื่อย้ายทั้ง folder; จัดการ dead process, timeout, atomic pointer update และ restart failure
Acceptance: promotion/rollback ด้วย synthetic runtime ผ่าน; crash ระหว่างสลับต้อง recover ได้; ไม่มี Tool side-effect replay แบบสุ่ม

## P4 — Self-Extension & Conversation Governance [เพิ่มคำแนะนำใน System Prompt และ Skill แล้ว; ยังไม่ได้ทำตัวจัดการ Tool Creation ครบ]
1. AI สร้าง Script/Plugin ใหม่จาก requirement ที่ผู้ใช้มอบหมาย; ลงทะเบียนตาม plugin.json + skill.md + schema + dependency/permission
2. คัดแยก "คำสั่งผู้ใช้จริง" จาก "เอกสารอ้างอิง/เว็บ/Tool Output"; delegation จากผู้ใช้มีขอบเขตตามไฟล์ที่ชี้
3. หยุด พัก ต่อ ยกเลิก และแก้เป้าหมายผ่านแชท; การยืนยันพิเศษสำหรับการส่ง secret/การกระทำย้อนกลับไม่ได้ใช้ข้อความผู้ใช้จริง
4. เพิ่ม Acceptance อัตโนมัติ: tests, lint, build, tool probe, health-check, release verify
Acceptance: demo ให้ Nori สร้าง tool ใหม่เพื่อแก้โจทย์, ทดสอบใน copy, migrate และกลับมาทำต่อได้

## เงื่อนไขด้านคุณภาพ
- ห้ามทำลาย User Data, credentials, Git history หรือเปลี่ยน live install โดยไม่ได้ตรวจสอบและมี rollback
- ห้ามนำผล stdout ที่โมเดลเห็นมาเทียบเป็น success; ต้องดู exit code / test result / actual file state
- ไม่ทำ live deployment โดยอาศัย unit test เพียงอย่างเดียว
- การเปิดสิทธิ์ใน Nori ไม่เท่ากับการเพิ่มสิทธิ์ Windows; สิทธิ์ UAC และ OS ยังมีผล
- เก็บสถานะสำเร็จจริง, ผลเทสต์, commit และสิ่งที่ยังค้างใน OngoingUnderstanding; เมื่อปลั๊กอินไม่พร้อมให้มี handoff ภายใน docs แทน
