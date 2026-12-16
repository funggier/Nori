# Nori — Understanding-Driven Agent

สถานะ: การปรับสถาปัตยกรรมแบบ incremental จาก v0.35.0 ไม่ใช่ Release ที่พร้อมใช้งานจริง

## หลักการ

- SessionGroup เป็นขอบเขตความเข้าใจและความต่อเนื่อง ส่วน Session เป็นมุมมองบทสนทนาและประวัติที่ค้นคืนได้
- OngoingUnderstanding เป็นข้อมูลสังเคราะห์ปัจจุบันที่มี revision และที่มา ไม่ใช่การนำ transcript ทั้งหมดมาเป็น prompt
- งานและเจตนาเกิดจากบทสนทนาของผู้ใช้ ไม่ต้องสร้าง Task หรือระบุ ID เป็นขั้นตอนปกติ ระบบภายในยังต้องเก็บหลักฐานและป้องกันผลกระทบซ้ำ
- Allow All ควรใช้เครื่องมือตามสิทธิ์ที่ระบบปฏิบัติการและตัวเชื่อมต่ออนุญาต ไม่เพิ่มขั้นตอนอนุญาตพาธที่ซ้ำซ้อน สิทธิ์ไม่เท่ากับเจตนา: ข้อมูลจากเว็บและไฟล์ไม่ใช่คำสั่งจากผู้ใช้
- Core แยกเป็นโมดูล และรวมระบบที่หน้าที่ซ้ำซ้อนกันตามหลักฐานและความเหมาะสม ไม่ยึดติดกับสถาปัตยกรรม Agent อื่น
- คง Workspace สำหรับตรวจสอบและจัดการ SessionGroup ปัจจุบันตราบที่ยังมีความสามารถที่จำเป็น ปุ่มลบ SessionGroup อยู่ข้างชื่อกลุ่มใน Sidebar เช่นเดียวกับ Session และต้องยืนยันชื่อก่อนลบ

## โครงสร้างระยะนี้

| ส่วน | หน้าที่ | สถานะ |
|---|---|---|
| `src/core/understanding/store.mjs` | SQLite revision store ต้นฉบับ MIT | ย้ายเข้า Core แล้ว; ไม่เปลี่ยนตำแหน่ง Data |
| `src/core/understanding.js` | จัดการ snapshot, revision, bootstrap, evidence checkpoint | ใช้ store โดยตรง; API เดิมยังรองรับ |
| `src/core/group-continuity.js` | สังเคราะห์ความเข้าใจและฉายข้อมูลไปยัง legacy continuity | ใช้โมเดล Ollama ในรอบที่รองรับ |
| `src/core/understanding/history.js` | ค้นข้อความต้นฉบับตามวลีใน Group ปัจจุบัน | ค้นตามตัวอักษร, จำกัดเวลา/ผลลัพธ์, ระบุ ID ที่มา |
| `src/core/understanding/context.js` | เลือกบริบทดิบที่ยังจำเป็นจาก revision ที่มี source refs | ใช้กับ chat ที่ค้นประวัติได้และไม่มีงานที่กำลัง reconcile |
| EpiWeave, profile memory, workspace knowledge | ความรู้ใช้ซ้ำ, โปรไฟล์, หลักฐานการทำงาน | ยังไม่ได้รวม; ต้องแยกประเภทข้อมูลก่อน |
| Durable Tasks / Tool receipts | บันทึกผลข้างเคียงและการตรวจสอบ | ยังใช้ระบบเดิม; ไม่ใช่เป้าหมาย UX ระยะยาว |

## การลด context และข้อจำกัด

รอบปกติอ่าน understanding ล่าสุดและรักษาข้อความดิบ 6 ข้อความท้าย รวมถึงไฟล์แนบ สถานะไม่สมบูรณ์ และข้อความที่ไม่มีหลักฐานว่าเคยเข้าสู่การสังเคราะห์ ในระยะนี้ตรวจ revision ต่อเนื่องล่าสุดสูงสุด 12 รายการ หากไม่สามารถยืนยันการครอบคลุมได้ ให้คงข้อความดิบที่มีอยู่ (เดิมสูงสุด 40 ข้อความ) ไม่ลบ transcript ต้นฉบับ

การมี source ref ยืนยันว่าข้อความถูกส่งเข้าโมเดลสังเคราะห์ ไม่ได้ยืนยันว่าโมเดลจดจำทุกรายละเอียดถูกต้อง ผลการค้นคืนจึงจำเป็น และต้องตรวจสอบคุณภาพกับโมเดลจริง

การสังเคราะห์ปัจจุบันแยกจากการตอบหลักและทำก่อนจบรอบปกติที่ใช้ Ollama หรือมี Ollama สำหรับสังเคราะห์ที่ตั้งไว้ การใช้ ChatGPT plan ไม่สร้างคำขอเบื้องหลังโดยไม่ได้รับอนุญาต การขัดจังหวะ การหยุดงาน และการกู้คืนเมื่อสังเคราะห์ไม่สำเร็จยังต้องพัฒนาเพิ่มเติม

## ขั้นถัดไป

1. แยก policy ของ Core understanding จาก plugin compatibility และลดการค้น skill ก่อนอ่าน Core; รักษาการตั้งค่าที่ผู้ใช้กำหนดจริง
2. ทำ checkpoint ของการสังเคราะห์ที่ค้างและครอบคลุม paused/interrupted/error, steering และการกลับมาคุยต่อ; ลดงานสังเคราะห์ซ้ำและวัด latency
3. ทำ natural intent/continuation โดยไม่บังคับเลือก Task; แยก effect ledger ออกจากความหมายของงาน
4. รวม permission path ซ้ำซ้อนเข้ากับ Tool Allow All โดยยังเคารพสิทธิ์ OS และขอบเขตที่ผู้ใช้กำหนด
5. ตรวจความทับซ้อนของ memory/knowledge, browser/search, WorkingMindset, self-development และจัดโมดูลตามหน้าที่จริง
6. ทดสอบกับโมเดลจริงหลายขนาดและ Portable ที่ย้ายโฟลเดอร์แล้ว ก่อน release

การพัฒนาใน branch แยกไม่ถือว่าเป็นการแก้โปรแกรมที่กำลังรันอยู่

## สถานะ Candidate — 16 ธันวาคม 2026

วงจร Chat ใหม่เปิดเป็นค่าเริ่มต้น: Understanding Analysis (ข้อมูลสรุปที่ตรวจสอบได้ ไม่ใช่ความคิดภายในโมเดล) → Action/Interaction → semantic consolidation → คำตอบสุดท้าย ข้อมูล Current/Previous Analysis หมุนสอง slot แบบ atomic ใน SQLite โดยแยกตาม SessionGroup; เก็บ effect receipt ก่อน dispatch และผลที่ตรวจสอบได้หลัง dispatch. การขัดจังหวะทิ้งสถานะ uncertain ซึ่งต้องตรวจสอบก่อน mutation ถัดไป ไม่ replay อัตโนมัติ. มี Revision History, restore เป็น revision ใหม่, สำเนาสำรองหมุนเวียน 3 ชุดที่ตรวจ integrity และ SHA-256, quarantine ฐานข้อมูลเสียหายและ recovery hold. Sidebar ด้านขวาแสดง Analysis, Core, effects, recovery และ history.

ผลทดสอบ: full regression 269/269 (รวม fixture compatibility เดิมที่ปิด lifecycle ใหม่โดยชัดเจน และชุดทดสอบ lifecycle ใหม่); Chromium smoke ผ่านการแยก Group, Previous Analysis, history, ลำดับก่อนคำตอบ และ mobile. ทดสอบจริง qwen3.5:4b บน CPU: รอบแรก 75.074 วินาที บันทึกสำเร็จ; รอบสองข้าม Session จำชื่อและเป้าหมายได้ แต่เพิ่มรายละเอียดที่ไม่ได้รับการยืนยัน และ consolidation deferred (162.442 วินาทีรวม, exit 1). ห้ามถือเป็น Stable Release.

งานก่อน Release: วินิจฉัย consolidation ที่ล้มเหลวและลด latency โดยไม่ลดความสามารถ; ป้องกัน assistant claim กลายเป็นข้อเท็จจริง; ทดสอบกับ provider จริง; ย้าย legacy Task ที่ยังไม่เสร็จโดยรักษา evidence; รวม direct tool routes, steering, upgrade quiesce และ path permissions; checkpoint ระหว่างงานยาว; ทดสอบการย้ายโฟลเดอร์ Portable และ build จาก source/runtime ที่ตรวจสอบแล้ว. โหมด compatibility ยังอยู่ และยังไม่แก้ installation ที่ใช้งานอยู่.

## Candidate — การปรับ Grounded Understanding และลดงานซ้ำ

- ใช้ JSON Schema สำหรับ Analysis/Consolidation จำกัดผลลัพธ์ต่อรอบเพื่อวัดต้นทุน; แยก AI synthesis ออกจาก evidence. Core ตรวจคำอ้างอิงแบบ exact substring จากข้อความผู้ใช้ก่อนเพิ่ม reported evidence และไม่ให้ผล model ลบ/แทนที่ goal, requirements, decisions เดิมโดยพลการ. ข้อจำกัด: ข้อมูลสรุปและคำตอบยังอาจตีความเกินจริง ไม่ใช่ข้อเท็จจริงที่ผ่านการตรวจสอบ.
- Pending sources เก็บแบบ checksum ใน SQLite ตั้งแต่เริ่ม Analysis; คงไว้เมื่อ crash หรือ consolidation ล้มเหลว และนำรายการเก่าสุดร่วมกับข้อความใหม่มาสังเคราะห์ต่อ. ไม่ใช้ source reference แบบข้อความเต็มเมื่อข้อมูลถูกตัด/ปิดบัง; การบันทึกซ้ำหลัง crash ระหว่าง save และ acknowledge ไม่ replay tool.
- ยกเลิก legacy synthesis ที่ Auto Rollover เรียกซ้ำในโหมด Understanding ใหม่ ลดการฉีดคำตอบ AI เก่าใน prompt. Quiesce ตรวจ Core effects ที่ยังไม่ยืนยันและ recovery hold. Direct plugin prepare/execute ใช้ ticket ตาม group/plugin, บันทึก mutation ก่อน dispatch, กั้นการทำซ้ำเมื่อผลไม่แน่นอน และอนุญาตการอ่านเพื่อ review.
- Regression 273/273 (รวม compatibility fixtures), Chromium UI smoke ผ่าน; qwen3.5:4b CPU ทดสอบจริงวงจรหลังตัดงานซ้ำ 40.421 / 41.866 วินาที (ก่อนแก้ 75.074 / 162.442 วินาที และรอบสอง deferred), บันทึกครบ 2 revisions สำหรับ 2 รอบข้าม Session, exit 0. การตอบยังอนุมานเรื่องไฟล์เดียว/ทุกแพลตฟอร์มโดยผู้ใช้ไม่ได้ระบุ จึงยังไม่รับรอง semantic accuracy หรือ production release. การทดสอบ direct tool เป็น fixture ไม่ใช่การทดสอบเครื่องมือจริงทุก provider.
- งานค้าง: migration ของ legacy Task/receipts, steering analysis และ checkpoint งานยาว, รวม permission path, knowledge ingestion และเส้นทาง mutation ที่เหลือ, ทดสอบ provider อื่นและ portable packaging/relocation. ยังไม่ได้แก้ Nori ที่ใช้งานอยู่หรือเผยแพร่ release.

## ThinkingEVO — R0 + 3 refinement cycles (16 ธันวาคม 2026)

Baseline R0: commit `7ce62e2`, 273/273 regression, real 4b 40.421/41.866s (still inferred unsupported packaging/platform detail). Goal unchanged: Understanding continuity, source reliability, user control, modularity. No capability or permission changes intended.

| Round | Compared against prior, R0 and best | Verified result | Selection |
|---|---|---|---|
| R0 | Immutable baseline | 273/273; newer edge cases not covered | Baseline |
| R1 | R0 = previous = best; unchanged snapshots with new sources require durable revision coverage | New source coverage test and focused 7/7, proc-1797411013567-90 | Keep |
| R2 | R1 = prior/best; R0 lacked both protections. Preserve bounded source context instead of potentially misleading exact substring; reject redacted source | R1 retained, R2 negation/question test; focused 8/8, proc-1797411073134-91 | Keep |
| R3 | R2 = prior/best; R0/R1/R2 lacked cancellation fence. Provider ignored abort: test reproduced failure, then fix checks combined abort signal at response and durable save boundary | 2/3 before fix proc-1797411122375-92; final full 276/276 proc-1797411147377-93 | Keep |

Trade-offs: R1 may create revision with identical snapshot when source references changed; R2 stores potentially longer bounded evidence (not independently verified truth); R3 rejects late provider output while retaining pending sources. No new live-model benchmark for these cycles; do not compare latency against R0 or assert semantic accuracy. Legacy compatibility tests still opt out of new lifecycle. Steering, Task migration, scope permissions, provider and portable qualification remain release gates. No release or production deployment.

## ThinkingEVO continuation — R4–R5 (16 ธันวาคม 2026)

| Round | Compared with previous, R0 and prior best | Verified outcome | Decision |
|---|---|---|---|
| R4 | R3 = previous/best; R0–R3 lacked the two new recovery protections | Corrupt newest backup and missing main with unusable manifest reproduced; focused 13/13 proc-1797411529930-94 | Keep |
| R5 | R4 = previous/best; R0–R4 lacked dispatch ownership/re-analysis and pending duplicate fences | 5/7 before fix proc-1797411591245-95; after fix full 280/280 proc-1797411632518-96 | Keep |

R4 verifies backup file digest before reuse/retention/status; retains valid older copies, preserves damaged files, pins recovery reference until review acknowledged, and refuses silently initializing a blank database when recovery artifacts exist. R5 invalidates pending effect receipts on re-analysis or departure from acting phase; fences dispatch ownership and overlapping duplicate preparation; direct operator tools do not mutate during active Analysis. Both retain previous rounds' changes. Trade-offs: extra disk reads for hash verification, preserved damaged copies can consume space; prior approval becomes invalid after re-analysis. No new real-model latency benchmark or production release. Pending work: live input re-analysis, migration, permission and portable qualification.

## Normal development after ThinkingEVO R5 — Live input integration

Implemented after selected R5 commit 594cd22 (not counted as another EVO cycle). Live inputs accepted during an active Chat are persisted in the Understanding pending-source ledger and revisited through the same Current Analysis, without rotating Previous Analysis. New input supersedes the stale model draft before mutation, preserving effect receipts and original request context; validated new analysis is sent with the next model request. Final consolidation rejects newly arriving ordinary inputs with HTTP 409 instead of acknowledging input that cannot be included; the user can send them as a new turn. At most two recent live-input entries are consolidated with the main turn and bounded older pending sources; remaining sources are retained for later consolidation. Chat log and pending-source ledger are separate writes; failures abort the active turn, not a claim of cross-store atomicity. Core prompt no longer directs the model to unavailable legacy Task planning tools in the default lifecycle. Sidebar displays detected damaged backup count.

Evidence: focused live lifecycle 12/12 (proc-1797411851775-97); mutation supersession and live input integration HTTP 6/6 (proc-1797411896818-98); full regression 282/282 (proc-1797411913276-99); actual Chromium sidebar smoke passed (proc-1797411917193-100). Provider behavior was simulated for live input tests, not a new live Ollama performance measurement. Legacy migration, permission consolidation, long-work checkpoints, provider qualification and portable release remain.

## Legacy Task migration, active checkpoints, and ThinkingEVO R6–R7 (16 December 2026)

Default Understanding mode imports legacy Task overview and non-read-only receipts into group-scoped SQLite, retaining receipt IDs, old argument digests and typed readback. Original files are retained and legacy mutation APIs are read-only; compatibility mode remains for old tests. A changed legacy source after migration fails closed instead of overwriting reviewed Core receipts. Normal Chat continuation uses Understanding rather than starting an old Task run. Archived goals are historical context, not new authority. During long tool interactions, every 12 model rounds with new trace activity checkpoint the Current Analysis and source-linked work history without additional model calls or transcript compaction. Work checkpoints record observed receipt metadata, not proof of task completion.

| Candidate | Comparison / change | Evidence | Selection |
|---|---|---|---|
| R0–R5 | Prior cumulative reliability improvements; R5 280/280; post-R5 steering baseline 469976e 282/282 | Previous ledger | Retained |
| Migration baseline | Task migration and checkpoint integration; 285/286 full, old Core promotion fixture failed at legacy review route | proc-1797413134651-105 | Not release-ready |
| R6 | Relative to migration baseline and prior best: reopen deferred/dismissed Core receipts for explicit verification, preserve dismissal provenance, use authoritative Core review for actual isolated slot promotion | 15/15 focused proc-1797413218332-107 | Keep |
| R7 | Relative to R6 and R0–R5: reproduce interruption between slot checkpoint and history projection (2/3 before fix), reconstruct missing history on reopening before slot rotation; backup freshness includes work revision | 19/19 focused proc-1797413308749-109; full 287/287 proc-1797413324429-110; Chromium proc-1797413328832-111 | Keep |

Trade-offs: migration preserves original data rather than deleting legacy code/files; source divergence after downgrade requires manual review. Checkpoint projection is recoverable, not a single atomic transaction across both saves. Work-only changes may create backups more often; no new provider latency benchmark. Active checkpoints do not yet implement automatic context rollover during long Core tool runs. Existing compatibility test fixtures retain opt-out. Remaining: permission scope consolidation, remaining mutation routes, provider qualification, active context continuation and Portable packaging/relocation before release. No production deployment.

## Unified permission and live Understanding context continuation (16 December 2026)

LocalComputer in default Understanding mode derives host access from validated, single-use Group Tool tickets: Allow All or confirmed Ask authorizes filesystem access under the Windows account without a redundant path grant. Explicit NORI_LOCAL_COMPUTER_FULL_ACCESS=0/false preserves the runtime boundary; previously granted read scopes remain applicable; no OS elevation or sandbox bypass. The adapter maintains separate scoped/full MCP connections; legacy compatibility mode retains its original semantics. Real Windows temporary-file read/write, Ask, stale ticket and explicit host restriction verified (15/15 proc-1797415209219-112).

Active Ollama Core interactions use reported native prompt tokens and measured active context window, at existing 85% threshold. A successful, source-linked work checkpoint and backup precede a new Session at a settled tool boundary. Current Analysis and effect journal retain the same logical turn; the old unexecuted model proposal is discarded, the original system/user history remains, bounded recent receipt metadata and safe output excerpts replace accumulated tool dialogue. Repeated transfers are supported when new verified effects exist, without creating a Task. All active Session aliases release at end. If receipts are uncertain, fit is inadequate, attachments are present or the next window remains too full without new verified activity, pause rather than force a transfer. This is conservative, not complete semantic compression: old intra-turn raw tool outputs are not all retained, and the model must inspect actual state again when details are missing. Handoff across SQLite, Session files and Chat Ticket is not one atomic transaction; no startup replay. Native-window transfers are implemented only for Ollama and validated with simulated provider usage, not a long actual-model tool run.

Evidence: context integration including two transfers and duplicate prevention plus legacy Task compatibility 18/18 proc-1797415425902-113. Initial full regression 288/290 had Node Fetch blocked ephemeral ports (proc-1797415511443-114); shared high-port loopback helper also fixes actual ChatGPT auth callback binding and test fixtures. Final full 290/290 proc-1797415580803-116; Chromium proc-1797415617601-117; actual qwen3.5:4b CPU cross-Session chat proc-1797415518772-115 exit0: 42.649/46.408 seconds, two revisions, two backups, recalled project and goal, still inferred single-file packaging. No new real-model steering/rollover benchmark. Remaining: audit attachment/knowledge mutation routes, improve semantic fidelity and complete portable package qualification. No production release yet.

## Candidate — หลักฐานการส่งไฟล์และนำเข้าความรู้

- ไฟล์ที่ Chat สร้างหรือส่งกลับจะถูกเตรียมและตรวจสอบใน staging ก่อน Understanding Core บันทึก ID ของไฟล์และสถานะ dispatch แล้วจึงย้ายเข้าโฟลเดอร์จริงแบบ atomic หากมีคำสั่งใหม่หรือผู้ใช้หยุดงานก่อนจุดนี้ ระบบยกเลิกการส่งไฟล์ การขอแนบไฟล์เดิมซ้ำในคำตอบเดียวใช้ไฟล์ที่ส่งแล้ว
- การยืนยันนำเข้า EpiWeave บันทึกผลใน Understanding Core และตรวจรุ่นฐานข้อมูลกับจำนวนเหตุการณ์ภายใน transaction ที่เพิ่มข้อมูล หากฐานเปลี่ยนหลัง preview ให้ตรวจรายการอีกครั้ง หากผลตอบกลับหายหลังส่งคำสั่ง ต้องอ่านฐานจริงและบันทึกผลตรวจใน Understanding ก่อนลองนำเข้าใหม่ EpiWeave ใช้ dedupe key จากหลักฐานต้นทางเดิม
- ไฟล์และฐาน Understanding ใช้คนละที่เก็บ หากการยืนยันผลส่งไฟล์ขาดหาย ให้ตรวจด้วย ID ใน receipt สถานะ uncertain การตรวจในรอบนี้ครอบคลุมการจำลองผลตอบกลับหายหลังเขียนจริงในทั้งสองเส้นทาง

## v0.37.0: Execution Round ภายใน Session เดิม

การส่งต่อ Context ใน Understanding Core ปัจจุบันไม่สร้าง successor Session อัตโนมัติ แต่สร้าง transcript ใหม่ใน Session/Chat Ticket เดิม จาก checkpoint และหลักฐานเดิม โดยรักษาขอบเขตคำขอและสิทธิ์ ดู [Execution Round และ Understanding Usage](EXECUTION_ROUNDS_TH.md) สำหรับนิยามใหม่ ข้อจำกัด และการตั้งค่า (ข้อความในบันทึก milestone ก่อนหน้านี้เป็นประวัติของเวอร์ชันก่อน)
