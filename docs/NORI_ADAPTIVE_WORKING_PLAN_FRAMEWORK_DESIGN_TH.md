# Nori Adaptive Working Plan & Framework – Design / Implementation Plan
วันที่ 28 ธันวาคม 2026 • แนวทางสำหรับรุ่นหลัง v0.47.11

## เป้าหมาย
Nori ทำงานบนความเข้าใจของโครงการที่เปลี่ยนแปลงได้ ไม่ใช้ Context เป็นประวัติทั้งหมดและไม่บังคับระบบ Task เดิม ผู้ใช้ต้องการให้คนหรือโมเดลรับช่วงงานข้าม Context ได้โดยรู้เป้าหมาย โครงสร้าง แผน ความพร้อม ผลสำเร็จ หลักฐาน และสิ่งที่ยังไม่ทราบ แม้ใช้โมเดลเล็ก/เครื่องช้า งานเล็กไม่ควรเสียเวลาเพิ่มในการทำพิธีวางแผน งานใหญ่หรือวิจัยสามารถดำเนินต่อเนื่องได้โดยปรับสมมติฐานและวิธีทำงานตามผลจริง

## หลักร่วม (Scientific working loop)
Goal → Understand → Form questions/hypotheses → Choose approach and check resources → Act/test → Observe evidence → Compare against success criteria → Revise understanding/plan. ไม่เป็นลำดับบังคับ; ทำสลับ/ย้อนได้ตามผลทดลอง ไม่จำเป็นต้องเรียกโมเดลเพิ่มเพื่อบันทึกข้อเท็จจริงหรือสร้างรายการสถานะโดย Core ไม่รับผลที่โมเดลกล่าวอ้างว่าเป็นความจริงอัตโนมัติ

## แยก 3 สัญญาข้อมูล
- Understanding: ทำไม เป้าหมาย ข้อกำหนด การตัดสินใจ ความรู้ ข้อสงสัย และสิ่งที่เรียนรู้
- Working Plan: จะบรรลุอย่างไร; เอกสาร Markdown/โครงสร้างแบบยืดหยุ่น มี scope, scale, framework hints, ผลลัพธ์/เงื่อนไขเสร็จ, โครงสร้าง/ความสัมพันธ์/ลำดับที่จำเป็น, ความพร้อม/ช่องว่าง, การทดลอง/ตรวจสอบ, ขั้นถัดไป; บันทึก Revision แบบ append-only และ CAS; ไม่เป็นรายการคำสั่งล็อกหรือสิทธิในการทำเครื่องมือ
- Workspace Resource Map และ effect receipts: Core บันทึกผลจริงตามเวลา, ไม่ใช่แผน, ไม่รวมเนื้อหาไฟล์ทั้งหมด

## สัดส่วน
- สนทนาหรือการกระทำง่าย: ไม่สร้างเอกสาร/ไม่โหลด Framework โดยอัตโนมัติ
- งานเล็ก: เป้าหมาย+แนวทาง+วิธีตรวจสั้นๆ; แบบย่อหากมีประโยชน์
- กลาง: องค์ประกอบหลัก, dependency/การตรวจผล, เครื่องมือ, ความเสี่ยง
- ใหญ่/วิจัย: high-level roadmap, การลงรายละเอียดแบบ progressive elaboration, สมมติฐาน/การทดลอง, ความสัมพันธ์, ประวัติ revision, เปิดข้อสงสัย, checkpoint หลักฐานและผลการเรียนรู้
Scale เป็นคำแนะนำไม่ใช่เพดานหรือจำนวนรอบ; โมเดลเปลี่ยนได้ตามสิ่งที่ค้นพบ

## Framework ใช้ร่วมกัน
แกนทั่วไป scientific working loop; โปรไฟล์ประกอบได้หลายแบบ: software/website (architecture, dependency, targeted changes + tests), learning/content (audience, curriculum prerequisite, examples, review & links), research (questions, hypotheses, source quality, measurements, reproducibility), organizing/maintenance (inventory/classify/preserve/move/discard/recheck, reversible changes & risk), creative/design (intent, constraints, iterations, review, output). ใช้ pattern ที่สนใจ ไม่ใช่ checklist บังคับต่ออาชีพ; เพิ่มได้ภายหลังโดยไม่กระทบ Core. Metadata ของแต่ละ Framework สั้น; อ่านรายละเอียดตามต้องการ, ห้ามโหลดทั้งหมดทุก prompt

## Incremental implementation หลัง v0.47.11 เผยแพร่
1. ตรวจ checkout/tag/OU checkpoint, สร้าง branch ใหม่จาก exact v0.47.11. ไม่แก้ runtime ของผู้ใช้หรือเว็บไซต์ C#.
2. RED/GREEN: Core per-Session working-plan store (root plan เป็นแผน Group; child ของ Group มีแผนของตนเอง), versioned current + historical revisions; atomic persistence, deterministic hash/source scope, CAS conflict, no implicit deletion/reset on Context change. Plan can be revised/new, old versions retained. Only persist bounded plan facts and source IDs, no private reasoning or secrets. Read-only scoped inspection with paging.
3. Framework catalog compact composable profiles, model-selectable (not classifier mandate). Scientific anchor and scale guidance. Optional native nori_read_work_framework(s) and nori_read_working_plan/nori_save_working_plan, no mandatory tool round and no API side effects/authority. Core binds source to current active Session/interaction; purpose alongside Understanding. Prefer existing pre-action generation guidance (no new dedicated model call) to encourage plan only for multi-stage uncertain projects; do not break strict existing schema or 8K prompt cap. Schema compact and lazy tool exposure; test simple chat remains lightweight.
4. Handoff: include bounded plan revision+summary (goal, scale, frameworks, current phase/next step) in actual full tool context, semantic Context synthesis and renewed Context. Full doc and history on demand. Reconcile plan with map receipts/current file state; model statements are hypotheses until justified, do not pretend checklist completion proves deliverable. Live user changes may revise plan; existing constraints and safe effect semantics remain.
5. User UI: read-only Working Plan display consistent with NoriCortex/Understanding inspector (current, revision history; no forced tab switching), if practical include in same release; actual goal successful without UI edits only if clearly specified. Big projects should be navigable, context budget independent of document length. Preserve current panels and settings, no duplicate status.
6. Tests: simple chat no extra model calls; model opts in on project; small/medium/large, combine profiles, save/read/revise across Context, CAS and scope isolation, restart/rollover, plan stale source vs updated user intent, no authority from plan, current actual evidence and next plan remain distinct; 8K payload cap. Test real Windows LocalComputer isolated and mock model, bounded actual small Qwen optional when available, not rerun heavy user's learning website. Full source, Chromium, Portable/Stop-Nori relocation, exact CI/tag/assets release gates.
7. Document Thai release, explicit limitations; publish stable v0.47.12 (check collision) only after exact gates, retain v0.47.11 benchmark checkpoint.

## Evidence and original rationale
OU R508–R511: v0.47.10 observed C# benchmark showed all tool executions succeed, yet context semantic handoff invented docs and duplicated writes. v0.47.11 captures actual assets. User's 19:42–19:54 discussion extends to human project work (rough end-to-end plan then progressive details; capability inventory, validation, adaptive priorities); Frameworks as common/domain knowledge applicable to diverse occupations (cleaning vs digital organizing) and scientific experimental process at differing project sizes. No rigid Task system.


## ข้อสรุปล่าสุดจากผู้ใช้ (20:21 ICT)
Framework กลางเป็นรูปแบบหลักสำหรับการลงมือทำงานทุกประเภท รวมงานวิจัย โดยใช้ขนาดงานกลางทั่วไปเป็นตัวอย่างหลัก เว็บไซต์เป็นเพียงหนึ่งกรณีประยุกต์ใช้ งานเล็กใช้แนวคิดแบบย่อ งานใหญ่เพิ่มรายละเอียดตามความซับซ้อน ส่วนการสนทนาปกติไม่ต้องสร้างแผนโดยอัตโนมัติ ทดสอบโจทย์ต่างประเภทมากกว่าหนึ่งชนิด.
