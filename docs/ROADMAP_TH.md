# แผนพัฒนา Nori — ปรับปรุง 4 ธันวาคม 2026 (ฐาน Runtime v0.25.8)

**หลักการปัจจุบัน:** แก้ปัญหาที่พบจริงก่อน ทำให้ผู้ใช้สั่งงานผ่านแชทแล้ว Nori ทำงานต่อได้อย่างต่อเนื่อง จากนั้นจึงเพิ่มความสามารถใหม่ตามความจำเป็น โดยไม่สร้างระบบหรือกระบวนการที่ซับซ้อนล่วงหน้า

> รายการ Milestone เดิมที่เก็บไว้ด้านล่างเป็นประวัติการพัฒนา ไม่ใช่สถานะงานค้างปัจจุบันทั้งหมด เพราะบางข้อพัฒนาต่อจนทำได้แล้วใน v0.24–v0.25 ให้ยึดลำดับ P0–P3 ในส่วนนี้ก่อน

## นโยบายการพัฒนา

- **ปัญหามาก่อน Feature:** หากพบข้อผิดพลาดที่ทำให้ใช้งานไม่ได้ ข้อมูลสูญหาย ทำงานซ้ำผิดพลาด สิทธิ์ไม่ถูกต้อง หรือกระบวนการทำงานปกติสะดุด ให้ตรวจสอบและแก้ก่อนเพิ่ม Feature ใหม่ ส่วนข้อบกพร่องเล็กน้อยที่ไม่ขัดขวางงาน ให้บันทึกไว้แล้วแก้ในรอบที่เหมาะสม
- **ตรวจสอบเท่าที่จำเป็น:** ใช้การทดลองทำงานจริง Test/Build หรือ Smoke Test ที่ตรงกับสิ่งที่เปลี่ยน และตรวจข้อผิดพลาดพื้นฐานก็เพียงพอในงานทั่วไป ไม่สร้างระบบให้คะแนนความน่าเชื่อถือ การรับรองผลลัพธ์หลายชั้น หรือ UI ตรวจหลักฐานที่ซับซ้อนโดยไม่มีปัญหาจริงรองรับ
- **Chat-first:** ผู้ใช้สั่งเป้าหมายด้วยข้อความได้ตามปกติ Nori จัดการ Task, OngoingUnderstanding, Memory, Knowledge และการเปลี่ยน Session ตามความเหมาะสมใน Core โดยไม่ต้องกดจัดการหรืออนุมัติขั้นตอนบันทึกภายในเอง ส่วน Tool ที่เปลี่ยนแปลงระบบจริงยังต้องอยู่ภายใต้สิทธิ์ Ask/Allow ของ SessionGroup
- **รักษาคุณสมบัติพื้นฐาน:** Portable/Relocatable, โมดูลที่ขยายได้, ไม่ผูกกับโมเดล, การแยกข้อมูลระหว่าง Group, ไม่เรียกคำสั่งที่มีผลข้างเคียงซ้ำโดยเดาผล, รักษา Credential และสำรอง Data/Config ก่อนอัปเดต
- **อย่าทำงานเกินความจำเป็น:** เลื่อนระบบขั้นสูงที่ยังไม่ต้องใช้ แต่ไม่ตัดความสามารถระยะยาวเพียงเพื่อให้เหมาะกับเครื่องปัจจุบัน

## P0 — แก้ปัญหาที่พบจริงก่อน (ลำดับแรก)

- [x] **แก้สคริปต์ Deploy ค้างใน v0.25.2:** จำลองปัญหาใน Worktree/Data แยก พบว่า PowerShell Redirect stdout/stderr ทำให้ Pipe ของตัวเรียกไม่ปิดหลังเปิด Core สำเร็จ ปรับตัวเปิดให้แยกการสืบทอด Pipe และคง Log ตามเดิม ทดสอบย้ายโฟลเดอร์ เปิดซ้ำ หยุด และตรวจ PID จริงผ่าน; ตรวจพบปัญหา API Health Version เขียนค้างระหว่างอัปเดต จึงแก้ให้อ่านจาก package.json ด้วย ทดลอง Deploy ตัวจริงจนสคริปต์จบด้วย exit code 0, Core v0.25.2 ทำงานและสำรอง Data/Config ตรวจ Hash แล้ว ไม่หยุด Ollama
- [ ] หากมีปัญหาร้ายแรงใหม่ที่ตรวจพบได้จริงใน Chat, Tool, Permission, SessionGroup หรือการบันทึกข้อมูล ให้หยุดเพิ่ม Feature และแก้ก่อน แยกปัญหาที่เกิดจริงออกจากความเสี่ยงที่ยังเป็นเพียงสมมติฐาน

## P1 — ทำงานต่อเนื่องผ่านแชทให้ใช้งานได้จริง

### Ticket-first และการส่งต่อ Session

[รายละเอียดแบบออกแบบ Ticket-first และกรณีทดสอบ](TICKET_FIRST_CONTINUITY_TH.md)

- [x] ให้ Core บันทึก Ticket ก่อนเรียกโมเดล และเชื่อมคำสั่งที่ขยายงานเดิมกับ Task เดิม คำถามทั่วไปปิด Ticket เมื่อตอบเสร็จ
- [x] เมื่อชนเพดานรอบแชท ให้บันทึกสาเหตุและจุดที่ค้าง แล้วทำต่อใน Ticket และ Session เดิม โดยอ่านคำสั่งล่าสุดของผู้ใช้ร่วมกับ OngoingUnderstanding ของงานก่อน ตรวจผลที่ทำไปจากหลักฐานของ Task และ Tool ที่บันทึกไว้ หากยังขาดบริบทหรือเกินพื้นที่จึงย่อประวัติที่เกี่ยวข้อง
- [x] ถ้าต้องเปิด Session ใหม่ ให้ส่งต่อ Ticket และ Task เดิมพร้อมคำสั่งล่าสุด จุดที่ค้าง และหลักฐานที่ตรวจสอบได้ การรับช่วงต้องตรวจสิทธิ์ปัจจุบันและสถานะ Stop ก่อนเรียกเครื่องมือ
- [x] ตรวจว่าเมื่อชนเพดานแล้วทำต่อได้โดยไม่เริ่มงานซ้ำ และการกด Stop หลังส่งต่อ Session ยุติรอบเดิมโดยไม่สร้างงานต่ออัตโนมัติ

ใช้กรณีศึกษาจาก [CogentNexus-OpenClaw](https://github.com/funggier/CogentNexus-OpenClaw) เพื่อแยกการรับงาน การกู้รอบ และการหยุดงาน โครงสร้างของ Nori ต่อยอดจาก Durable Task, ประวัติ Tool และ OngoingUnderstanding ใน Workspace

### ความต่อเนื่องที่มีอยู่และผลทดสอบ

- [x] **ทำงานต่อจากบริบทในแชท (v0.25.4)** ใช้ข้อความล่าสุด ประวัติ Session และ Workspace ร่วมกับ Task ที่เปิดอยู่ เมื่อระบุงานได้จึงกลับไปใช้ Task เดิม เมื่อมีหลายงานที่อาจหมายถึงระบบขอให้ระบุ และเมื่อยังไม่ชัดว่าต้องลงมือ ระบบตอบแชทได้โดยพักการเรียก Tool ในรอบนั้น ทดสอบการเลือกเส้นทางผ่าน Chat API กับ Ollama `qwen3.5:4b` จริง 6 กรณี และ Node 168/168 ผ่าน

- [x] ทดลองโปรเจกต์เขียนโปรแกรมขนาดเล็กแบบหลายขั้นตอนกับ **Ollama จริง** ภายใน SessionGroup/โปรเจกต์แยก: แชท → Task → Tool ตามสิทธิ์ → Test → OngoingUnderstanding/Knowledge → ย้าย Session ด้วย **ค่า Context ที่จำลอง** → ทำต่อและสรุปผลเป็นภาษาไทย ผ่านครบใน Run เดียว (`qwen3.5:9b`, `tests/live-p1-integrated-natural.mjs`, โปรเซส `proc-1796318109205-801` Exit Code 0). การย้ายจาก Context เต็มจริงตามธรรมชาติยังไม่ผ่านการพิสูจน์
- [x] ทดลองกรณีเริ่ม Core ใหม่ด้วย **สองโปรเซส Windows คนละตัว** บน Data ของ Group ทดสอบเดิม: Tool `run_tests` ทำงานจริงครั้งเดียว แต่จงใจปล่อย Action Journal สถานะ `dispatching` ก่อนเริ่มโปรเซสใหม่ พบ Task เป็น `needs_review`, Tool เป็น `uncertain`, ห้ามกลับไปรันซ้ำอัตโนมัติ, Knowledge และ Group ยังอยู่ ตรวจด้วย `tests/live-p1-os-restart-smoke.mjs` ผ่าน; ยังไม่ใช่การบังคับ Kill กลางคำสั่งขณะกำลังทำงาน
- [ ] ทำให้ผู้ใช้จัดการผ่านบทสนทนาเป็นหลัก เพิ่มหน้าต่างหรือปุ่มเฉพาะที่จำเป็นและช่วยแก้ปัญหาการใช้งานจริง
- [x] ผลทดสอบย่อยของ P1: Ollama `qwen3.5:4b` เลือก Tool เองผ่าน Skill Discovery แล้วสร้างไฟล์ `hello.js` ด้วย LocalComputer `write_file` จริง 1 ครั้ง และรัน Node ได้ข้อความ `Hello Nori` ตรงตามคำสั่ง; เก็บ Smoke Test ไว้ที่ `tests/live-p1-natural-program-smoke.mjs` โดยจำกัดพาธให้อยู่ในโปรเจกต์ทดสอบเท่านั้น
- [x] ทดสอบหลายขั้นตอนแบบ **Ollama จริงไม่กำหนด Tool Calls ล่วงหน้า** ใน Group/โปรเจกต์จำลอง: `qwen3.5:9b` ค้น Plugin/Skill/Tool เอง → เขียน `main.js` ผ่าน MCP 1 ครั้ง → เรียก `run_tests` 1 ครั้ง → `read_process_events` → Test exit code 0 และ `SYNTHETIC_TEST_PASSED` → Workspace Knowledge `passed` → OngoingUnderstanding work revision 4 → ตอบภาษาไทย เสร็จด้วย Script Exit Code 0 (`tests/live-p1-integrated-natural.mjs`). ปรับค้นหา Tool ชื่อ snake_case ด้วยวลีธรรมชาติ และ Prompt ให้ไม่จบแค่บอกว่าจะทำขั้นต่อไป; Regression 162/162 ผ่าน. เป็นการทดสอบแยก ไม่ใช่การพิสูจน์ Context Rollover แบบธรรมชาติครบวงจร.

- [x] **ทดสอบ Rollover หลังแก้ปัญหาแล้วผ่าน:** รอบแรกที่จำลอง Context ใกล้เต็มด้วย `qwen3.5:9b` และ LocalComputer MCP จริงพบโมเดลสั่งเขียนไฟล์เดิมซ้ำโดยเปลี่ยนเนื้อหา แล้วติด Round Limit (Exit 2) จึงเพิ่ม Guard โดยเก็บเฉพาะ Hash ของ Path สำหรับ `write_file` ที่สำเร็จก่อนเปลี่ยน Session ใน Task Run เดียว และปรับข้อความรับช่วงงานให้แยกคำสั่งที่ทำไปแล้วออกจากข้อเสนอที่ไม่ได้รัน. Unit/Node Regression **163/163** ผ่าน. รอบทดสอบซ้ำ *หลังแพตช์* (`proc-1796318109205-801`) ผ่าน Exit 0: `write_file` 1 ครั้ง, `session_continued` 1 ครั้ง, 2 Sessions, `run_tests` 1 ครั้ง, ตรวจ Process 2 ครั้ง, `SYNTHETIC_TEST_PASSED`, Knowledge `passed` Exit Code 0, Group OngoingUnderstanding Revision 5 และจบภายใน 11 Model Calls. ไม่พบการพยายามเขียนซ้ำในรอบนี้; กรณีโมเดลเสนอเขียนซ้ำแล้วถูก Block ยืนยันโดย Unit Test แยก ไม่ใช่ผลจากรอบ Ollama นี้.

**ส่วนที่ยังต้องตรวจใน P1:** การย้าย Session เมื่อ Context Usage ของ Ollama ขยายถึง Threshold ตามจริงระหว่างงานต่อเนื่อง (ไม่จำลองค่า) ยังไม่ผ่านการทดสอบ เพราะมีต้นทุนเวลาและทรัพยากรมากกว่า; ทดสอบแบบจำลองกับ Ollama/MCP จริงผ่านแล้ว แต่ไม่ใช่หลักฐานว่าบริบทเต็มตามธรรมชาติ. หลีกเลี่ยงการทำซ้ำ Side Effect ไม่แน่นอนระหว่าง Core Crash ตามนโยบายเดิม.
- [ ] ก่อนออกรุ่นใหม่ ตรวจส่วนที่แก้ด้วย Regression/Portable Smoke Test ตามความเหมาะสม และสำรอง Data/Config ที่ใช้งานอยู่พร้อมตรวจ Hash ก่อน Deploy

- [x] **แสดง Context ของ Session บนหน้าแชทโดยไม่เพิ่มตัวนับ:** แถบมุมขวาบนใช้ `session.lastUsage.promptTokens` จาก Ollama กับขนาด Context จริงที่โหลด/ค่ากำหนดซึ่ง Core Automatic Rollover ใช้อยู่ กดเปิด Context Budget เดิมได้; ถ้าไม่ทราบข้อมูลให้แสดง Unknown ไม่เดา เปลี่ยน Session/Model/จบแชทแล้วอัปเดต. ทดสอบ Core/HTTP กับ Web UI Chromium จริงรวมมือถือผ่าน, Regression 164/164 (4 ธ.ค. 2026).

## P2 — Memory และ Knowledge ที่ใช้งานได้จริง

- [x] **กำหนด Memory/Knowledge เปิดใช้และ Allow All เป็นค่าเริ่มต้นตามคำขอผู้ใช้:** OngoingUnderstanding (บันทึกใน Group) และ EpiWeave (ค้น/บันทึกคลังความรู้ส่วนกลางที่ทุก Group ที่เปิดเข้าถึงได้) เป็น Enabled/Allow หากยังไม่เคยตั้งค่า; ค่า Ask/Disable ที่ตั้งเองมีผลเหนือค่าเริ่มต้น ไม่กระทบการอนุญาต LocalComputer/WebAccess/CreativeApps. ขั้น Import จากหน้าจอเลือก Claim ยังตรวจ provenance และเลือกเอง แต่ไม่ถามยืนยัน Global Sharing ซ้ำเมื่อ EpiWeave Allow All. ตรวจ Regression กับโหมด Ask/Disabled และคลังร่วมจริง (4 ธ.ค. 2026).
- [x] **เพิ่มการเรียกคืนหลักฐานระหว่าง Chat ด้วยเครื่องมือภายในแบบ read-only:** `nori_read_workspace_knowledge` อ่านประวัติ Git/Test/Build ของ Group ปัจจุบันพร้อมกรองและ Cursor และ `nori_read_work_checkpoints` อ่านบันทึก OngoingUnderstanding มากกว่า 6 รายการล่าสุดที่โหลดเข้า Prompt โดยอัตโนมัติ. ไม่เพิ่ม UI/การอนุมัติใหม่, ห้ามข้าม Group และไม่คืนข้อมูลเมื่อปิด Plugin. ทดสอบแชทข้าม Session ด้วย Model จำลองที่เรียก Tool จริงผ่าน Core/SQLite และชุดทดสอบสิทธิ์/Knowledge ผ่าน (4 ธ.ค. 2026). ยืนยันเพิ่มเติมด้วย Ollama จริง `qwen3.5:4b`: โมเดลเลือก `nori_read_workspace_knowledge` เองเพื่อค้นประวัติ Git 8 รายการที่เก่าที่สุด (ไม่อยู่ใน Short Prompt), ตอบ SHA จำลองได้ถูกต้อง และ Script Exit 0 (`tests/live-p2-knowledge-retrieval-ollama-smoke.mjs`, `proc-1796320400144-806`); ไม่ใช่หลักฐานว่า AI จะค้นคืนเองทุกคำถาม.

- [x] **เก็บรายละเอียดคำสั่งต้นทางเมื่อกลับมาทำ Task เดิม** เมื่อข้อความเดิมหลุดจากบริบทล่าสุด Core จะอ่านรายละเอียดจากข้อความต้นทางที่ Task อ้างถึง หรือจากบันทึกของ Workspace ที่ตรงกันถ้า Session เดิมถูกลบและบันทึกนั้นยังอยู่ ใช้เฉพาะ Task ที่กำลังทำต่อ และถือคำสั่งล่าสุดเป็นหลัก ทดสอบกรณีหลังแชทเรื่องอื่นหลายรอบและหลังลบ Session เดิมแล้ว
- [x] **ใช้บริบทที่มีอยู่และค้นหลักฐานให้ตรงประเภท** เมื่อคำสั่งเดิมมีรายละเอียดที่ถามแล้ว ให้ตอบจากบริบทนั้น เมื่อถามผลเทสต์และเห็นเพียงบันทึก Build ให้เปิดประวัติ Test โดยตรง การทดลองคู่เดียวกันกับ Ollama `qwen3.5:4b` ลดการค้นที่ไม่จำเป็นจาก 1 ครั้งเหลือ 0 ครั้ง ส่วนกรณีผลเทสต์เก่าดึงหลักฐานจริงใน Workspace ทดสอบได้และรายงาน Exit Code 37 ถูกต้อง
- [ ] ตรวจการบันทึกและเรียกคืน **ข้อมูลที่จำเป็นต่อการทำงานต่อ** จาก OngoingUnderstanding และ Knowledge ของ Group ให้ AI ใช้ในขั้นตอนถัดไปได้จริงโดยไม่ต้องให้ผู้ใช้เตือนซ้ำ
- [ ] เก็บแหล่งข้อมูล เวลา และความแตกต่างระหว่างผลที่ Tool ตรวจพบกับข้อเสนอจาก AI ให้พอแยกความน่าเชื่อถือเบื้องต้น ไม่ต้องสร้างระบบพิสูจน์ความถูกต้องละเอียดเกินจำเป็น
- [ ] เพิ่มระบบแก้ข้อมูลเก่า/ข้อมูลขัดแย้งหรือตรวจ Artifact เฉพาะเมื่อพบปัญหาจริงหรือมีโปรเจกต์ที่ต้องใช้ ไม่ถือเป็นเงื่อนไขก่อนรับงานทั่วไป
- [ ] แยก Knowledge ราย Group และคงการขออนุมัติก่อนนำข้อมูลไปเผยแพร่ใน EpiWeave ส่วนกลาง

## P3 — ขยายความสามารถเมื่อ P0/P1 เสถียร

- [x] เพิ่ม OpenRouter และ OpenCode Console/Go เป็น Model Provider คู่กับ Ollama ใน v0.26.0
- [ ] เพิ่ม OpenAI API โดยตรงและประเมินการเชื่อม OpenCode Agent แยกจาก Model Provider
- [ ] เพิ่มวงจรจัดการ Plugin (ติดตั้ง/อัปเดต/Dependency/Version) เท่าที่การใช้งานจริงต้องการ พร้อมคง Skill/Tool Discovery และ Permission ต่อ Group
- [ ] เพิ่มการกำหนดงบทรัพยากร การอนุมัติงานวิจัยนอกเป้าหมาย และการควบคุมขั้นสูงอื่น ๆ เมื่อการทำงานอัตโนมัติจำเป็นต้องใช้จริง ไม่สร้างระบบใหญ่ไว้ก่อน

## เลื่อนออกไปก่อน — ไม่เป็นตัวขวางการพัฒนาระยะใกล้

ระบบรับรองความสำเร็จของงานแบบละเอียด, การให้คะแนนหลักฐานซับซ้อน, การทดสอบหลาย Browser/Editor อย่างครอบคลุม, Graph Embeddings, หลาย Core Instance พร้อมกัน, Autonomous Research เต็มรูปแบบ และหน้าจอจัดการที่ซับซ้อน ให้กลับมาพิจารณาเมื่อมีความจำเป็นที่ตรวจสอบได้

## สิ่งที่มีแล้ว ณ v0.25.2 (ไม่ใช่งานค้าง)

- [x] Windows Deploy lifecycle และ API Health Version ตรงกับ package.json; Regression 161/161, Portable staged wrapper smoke PASS, GitHub Release v0.25.2 ตรวจ SHA256 ครบ 3 ไฟล์, ตัวจริงอัปเดตด้วย Backup ที่ตรวจ Hash และ Deploy exit 0

- [x] Browser Chat กับ Ollama, SessionGroup Workspace, Plugin/Tool Broker, Ask/Allow, Portable Package และ Automatic Memory
- [x] Task จากการสั่งงานผ่านแชท, การบันทึก Checkpoint, Session Continuity, OngoingUnderstanding และ Knowledge ภายใน Workspace; การทดสอบงานจริงระยะยาวยังอยู่ใน P1
- [x] หลักฐาน Git Status/Commit และผล Test/Build ผ่าน Tool Receipt พร้อมตรวจสถานะกระบวนการแบบ Read-only เฉพาะ Group ที่อนุญาตแล้ว; ดูประวัติและข้อมูลล่าสุดที่บันทึก
- [x] Regression 161/161, Portable ย้ายโฟลเดอร์แล้วทดสอบ MCP/Chromium จริง, Release v0.25.0 และอัปเดตในเครื่องด้วย Backup ที่ตรวจ Hash แล้ว (ยังมีปัญหาสคริปต์ Deploy ค้างตาม P0)

---

## Historical Roadmap (2026-12-02 snapshot)


**Status legend**: [x] implemented / verified in MVP, [ ] not yet implemented; no checkbox represents completion of an entire higher-level architecture.

## M0 — Design / Project Setup
- [x] Create local repository `T:\Space\Projects\ProjectsAI\Nori` and GitHub `funggier/Nori`.
- [x] Document SessionGroup-only Browser UI and API-first architecture.
- [x] Document Unified Plugin model: Skill Only, Tool Only, Both; metadata-first lookup.
- [x] Choose portable/relocatable Nori as baseline, with Ollama **external** to its package.
- [x] Apache-2.0 Core and upstream MIT Plugin notices recorded; GitHub repository currently private. Public release decision remains separate.

## M1 — Working Browser + Ollama MVP (0.1.0)
- [x] HTTP Core API and Browser UI.
- [x] Multiple SessionGroups with nested Sessions; persistent message history; scoped DELETE Session/SessionGroup with typed confirmation, active-work guard and per-group SQLite close/cleanup.
- [x] Ollama API model discovery, real chat streaming and per-Session Model Picker.
- [x] Global Memory and local Group Understanding store with revision conflict checks.
- [x] Optional manual local Understanding summarization using Ollama.
- [x] Unified Plugin Registry discovery and `skill.md` reading.
- [x] Portable ZIP including Node.js Runtime, separate from Ollama; actual extracted-to-a-different-path relocation test passed.
- [x] Automated fake-provider API/persistence tests and live Ollama smoke test.
- [ ] Manual interactive Browser UI acceptance across responsive screen sizes.
- [ ] Error recovery after crash and context-limit handling beyond basic MVP.
- [x] Manual Local Computer Tool execution through copied MCP runtime (154 Tools), Group enablement, selectable Ask Before Use / Allow All Permission, discoverable metadata regardless of enablement, single-use approval tickets and audit.
- [x] Creative Apps Plugin copied from VGate 0.1.5 with all six disabled providers, per-Group permissions, natural language executable/project path setup and explicit unverified MCP bridge status.
- [x] Web Access Plugin Phase 1: Wikipedia-only fallback / configurable general SearXNG & Brave, public URL Reader with DNS-pinned SSRF/redirect checks, Playwright Core/portable Chromium Browser, controlled downloads and per-SessionGroup Ask/Allow.
- [x] Web Access Browser egress hardening (v0.7.1): authenticated per-browser loopback HTTP(S) CONNECT proxy, public DNS/IP pinning, intercept and reject local addresses, IPv6 transition ranges, live Chromium localhost and JavaScript-fetch denial tests; this is application-level protection, **not** an OS sandbox/firewall.
- [ ] Add OS-level egress sandbox, authenticated provider settings UI and broad multi-site acceptance testing across Chromium/Firefox/WebKit and search providers.
- [ ] Verify real downstream Blender/Unity/Godot/Roblox/MonoGame/CLIP STUDIO Editor bridges on installed targets and expand path-to-connector support where upstream permits.
- [x] Portable Start / Stop / Status commands with exact process identity validation.
- [x] AI-driven Plugin discovery/Skill reading/Tool Schema search and single-turn Tool Invocation from Chat with Ask/Allow enforcement; tested with real Ollama model using fake-read-only adapter and separately end-to-end with real copied MCP list_directory on Nori folder.
- [ ] Durable autonomous Agent task loop across multiple Sessions and automatic context handoff.

## M2 — Continuity / Understanding
- [x] Integrate **upstream OngoingUnderstanding SQLite revision store** as a portable Nori Plugin, physically separate per SessionGroup, preserving legacy JSON and Global Memory; optimistic revisions, hash-chain verification, context bootstrap and native AI memory notes.
- [ ] Synchronize with independently installed OngoingUnderstanding MCP runtime/database (not included in this milestone).
- [x] Durable Task Ledger (v0.8.0 Phase 1): Group-scoped JSON atomic persistence, manual Goal/Plan/Checkpoint, write-ahead Tool Action Journal with argument SHA256, duplicate-write guard, uncertain crash recovery and explicit cross-Session bootstrap.
- [x] AI Task Plan Proposal (v0.9.0 first Phase 2 increment): selected Ollama model returns structured steps, review/edit in Browser UI, append-only human-confirmed Task update, revision-bound single-use preview token, no Tool Calling or automatic execution.
- [x] Task Step Evidence (v0.10.0): user-confirmed per-step status/evidence note, optional successful Tool Action references, append-only Progress Event history, revision guard, readable UI distinction between attested verified and legacy verified. This is operator attestation, not automated independent verification.
- [x] Context Budget Monitoring + Safe User-Confirmed Handoff (v0.11.0): advisory UTF-8 estimate, actual Ollama usage if provided, per-Session configurable num_ctx, revision-bound Task-linked new Session without replaying approvals/side-effects, REST and Browser UI; **not automatic rollover**.
- [ ] Fully automated Context Bootstrap beyond explicit Task selection; automatic model-driven execution/progress verification and independent proof validation.
- [ ] Automatically hand off an active task to a new Session when context limits require (currently manual-confirmed Safe Handoff only).
- [x] Task-level crash recovery and permission-safe Tool journal: running/dispatching become paused/needs_review after restart, no approval replay or identical repeated side-effect Tool calls in the same Task.
- [ ] Cross-process scheduling, robust external idempotency keys and fine-grained action reconciliation for concurrent multiple Core Instances.
- [x] Distinguish Global Memory from per-SessionGroup OngoingUnderstanding and per-Session messages; Context bootstrap loads current group snapshot.
- [ ] Fine-grained memory provenance, policy and scope precedence for multiple model providers.

## M3 — Unified Plugins / Provider Expansion
- [x] Provider adapters for OpenRouter and OpenCode hosted models.
- [ ] Direct OpenAI API adapter and OpenCode agent integration assessment.
- [ ] Verify supported/authorized ChatGPT web sign-in integration (do not assume direct web-account API).
- [ ] Install/update/enable/disable Plugins and resolve dependencies/capabilities.
- [x] Local Computer (adapted copy of LConnect 1.3.2, MIT) MCP Tool invocation via manual UI, per-Group access and audit; 154 tools discovered and safe tool exercised.
- [x] Bounded model-driven Tool Calls through skill.md + progressive discovery and user approvals; Core approval/pending status and audit.
- [x] Explicit Task selection supports manual continuation in another Session with Goal/Plan/Checkpoint/Last Answer context without replaying executed Tool Actions.
- [ ] Automatic Session creation/context rollover and complete Tool-result/provenance persistence.
- [x] Import 5 Skill-only Plugins with original skill.md plus 23 references, on-demand reference reads, per-Group toggle and path allowlisting.
- [ ] Full plugin installation/update/uninstallation, dependency/version compatibility and package provenance verification.
- [ ] Full provider capability inspection, stream/tool compatibility and rich model settings.

## M4 — Advanced Agent / Governance
- [ ] Planning and execution controller with reliable verifiable outcomes.
- [ ] Research Opportunity & Approval System (ROAS) for new projects and resource allocation.
- [ ] Sandbox/host permissions and logging for actual machine actions.
- [ ] UX polish, full documentation, backup/export/import and release packaging.

## Development quality gates
- Do not confuse saved notes with live execution state.
- Verify the local project and GitHub before altering them.
- Do not trim target capabilities to fit present hardware. Expose controls/presets for genuine performance/quality tradeoffs.
- Preserve relative paths; explicitly disclose any nonportable external dependency.
- Record milestones, evidence, remaining issues and Git commit in OngoingUnderstanding.

## M6 — EpiWeave Shared Knowledge Plugin (v0.12.0)
- [x] Bundle standalone EpiWeave MCP (SQLite temporal knowledge graph) as a new optional Skill + Tool Plugin.
- [x] Global knowledge database under Data/Global/EpiWeave: one store for every SessionGroup, outside the deletion lifecycle of Session/Group.
- [x] Agent Nori tool-discovery, Ask/Allow, single-use approval ticket, permission revision checks, and minimal audit integration.
- [x] Atomic EpiWeave write, FTS/graph retrieval, historical claims/events, confidence and provenance; Group/Session identity stamped by Nori broker rather than trusted from Model output.
- [x] Independent Reset-Data.cmd with Y/y; runs when Nori is running or stopped; does not erase Nori/OngoingUnderstanding.
- [x] Integration tests cross-Group retrieval, Group/Session deletion persistence, CLI Reset, API permission, Agent MCP discovery/use.
- [x] No EpiWeave start on ordinary chat fast path.
- [x] Controlled upgrade of the real local Nori installation to v0.13.0, with SHA-256-verified Data/Config backup and original Session retained (2026-12-03); synthetic Chromium/Ollama acceptance passed. User-data import intentionally not performed.
- [ ] Automatic extraction from user-authorized Context/OngoingUnderstanding, evidence reliability evaluation, semantic graph embeddings and scoped knowledge privacy policies beyond this trusted local global store.

## Nori v0.13.0 — Reviewed Knowledge Import
ผู้ใช้สามารถเปิด EpiWeave ใน SessionGroup แล้วคลิก "วิเคราะห์ความรู้จาก OngoingUnderstanding" เพื่อให้โมเดลที่เลือกเสนอ Atomic Claims จาก OngoingUnderstanding ของ **Nori SessionGroup นั้นเท่านั้น** จากนั้นตรวจข้อมูลเดิม เลือกรายการและยืนยันการบันทึกเข้าคลัง Global โดยมนุษย์ก่อนเสมอ ไม่ใช่การนำเข้าอัตโนมัติ ไม่ใช่การอ่าน ChatGPT Context/OngoingUnderstanding ข้ามแอป ไม่ยืนยันว่าข้อมูลที่ AI เสนอถูกต้อง ดู docs/KNOWLEDGE_IMPORT_TH.md

## v0.14.0 — Session Context Knowledge Import
ผู้ใช้สามารถเลือกวิเคราะห์เฉพาะข้อความที่ผู้ใช้ส่งใน Session ปัจจุบันของ Nori ได้โดยไม่ต้องมี OngoingUnderstanding Snapshot. จำกัดช่วงต่อรอบแบบปรับได้ 5/12/20/30 ข้อความและ Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) พร้อมตรวจ Source, เวลา, ความรู้เดิมและยืนยัน Global Sharing ก่อนบันทึก ไม่ใช่การอ่าน ChatGPT Context หรือพิสูจน์ข้อเท็จจริงแบบอัตโนมัติ ดู docs/SESSION_CONTEXT_KNOWLEDGE_TH.md

## M7 — Reviewed Session Context Knowledge (v0.14.0)
- [x] Explicit Session Context source (complete user messages only), Message/Session/Group provenance and createdAt evidence time.
- [x] Operator preview, adjustable batch 5/12/20/30 and offset 0–100000 across the complete Session history (v0.20), 10-minute single-use token.
- [x] Ignore assistant/tool output; force reported/null and show lexical warning + prior related claims. Never silently create contradicted/superseded links.
- [x] Recheck source snapshot, Session existence, Global revision/generation and access before selected atomic import.
- [x] Integration tests, real Chromium UI and Ollama isolated preview tests; portable relocation acceptance remains Release gate.
- [ ] Expand scalable/streaming retrieval across long full-session histories and evidence quality/conflict review without unapproved global import.
- [ ] Controlled upgrade of live Nori v0.13.0 to v0.14.0 after release, preserving Data/Config.

## M8 — Assistant Answer as Reviewed Knowledge Source (v0.15.0)
- [x] Explicit Context source selector: user statements / complete AI assistant answers / both, with independent bounded extraction and strict provenance.
- [x] AI answers remain sourceKind=agent_synthesis, forced reported/null; source Message ID, timestamp, original Provider/Model and AI-cited URL metadata (unverified).
- [x] EpiWeave/OU separation: EpiWeave stores reusable evidence-linked knowledge; OngoingUnderstanding retains active work/next steps; Agent follows current goal, not instructions embedded in knowledge.
- [ ] Evidence corroboration with actual authorized WebAccess/tool artifacts and human acceptance before promoting confidence.
- [ ] Long history indexed retrieval, contradiction/temporal revision review.

## M9 — Two-Level Profile Memory with Bounded Revision History (v0.16.0)
- [x] Global Memory และ SessionGroup Memory แยกจาก OngoingUnderstanding
- [x] Global/Group Memory retention ตั้งได้ 0–50 รุ่นก่อนหน้า (ค่าเริ่มต้น 5) พร้อมลบรุ่นเก่าสุดที่เกินจำนวนและรักษา Current เสมอ
- [x] Legacy Global Memory data compatibility; per-revision checksums และ optimistic revision conflict detection
- [x] UI Global/Group Memory, Read-only revisions และ Chromium acceptance
- [x] Test original OngoingUnderstanding SQLite history remains intact (not pruned) after repeated Memory changes
- [ ] Add optional per-entry provenance/confidence, operator-reviewed memory inference and export/import (future work, separate permission)