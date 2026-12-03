# EpiWeave + Nori — คู่มือใช้งาน (v0.12.0)

## เป้าหมาย
EpiWeave เป็น Plugin คลังความรู้ Temporal Knowledge Graph แบบ Global ช่วย AI เก็บและค้นคืน Entity/Claim, Typed Relations, Evidence, Provenance, confidence, verification status, valid/observed/recorded times และประวัติ supersedes/supports/contradicts โดยแยกตัวจัดเก็บเป็น MCP Process ไม่โหลดอยู่ใน Normal Chat Path

โค้ดต้นทาง EpiWeave: https://github.com/funggier/EpiWeave (commit 04dc0b6) ส่วน Nori บรรจุสำเนา MCP Server และ SQLite store ภายใต้ Plugins/EpiWeave พร้อม License Apache-2.0 และรักษา EpiWeave เป็นโครงการแยกจาก Core

## คลังส่วนกลางและการลบข้อมูล
- มีฐานข้อมูล SQLite **ชุดเดียวต่อ Nori installation**: Data/Global/EpiWeave/epiweave.sqlite ใช้ร่วมกันทุก SessionGroup
- การลบ Nori Session หรือ SessionGroup ไม่ลบความรู้หรือประวัติที่เคยบันทึกลง EpiWeave
- การ Disable Plugin ของ Group หนึ่งจะไม่ลบความรู้ในฐานข้อมูล และ Group อื่นยังใช้ฐานเดิมได้
- ข้อมูล originGroup / originSession เป็นเพียง Provenance ไม่ผูกอายุความรู้เข้ากับวงจรชีวิตกลุ่ม
- ถ้าลบ/แทนที่ทั้ง Data/Global/EpiWeave โดยไม่สำรอง คลังก็จะหายไปตามไฟล์ จึงต้องรักษาโฟลเดอร์ Data เมื่ออัปเกรด Nori
- EpiWeave Standalone ใช้คลังของตัวเองตามค่าเริ่มต้น จะไม่แชร์กับ Nori อีก installation โดยอัตโนมัติ; ต้องกำหนด EPIWEAVE_DATA_DIR เหมือนกันจึงชี้ไป DB ชุดเดียวกัน

## วิธีใช้งาน
1. เปิด Nori เลือก SessionGroup
2. เปิดหน้า Plugins เปิด EpiWeave for this Group (ค่าเริ่มต้น Disabled)
3. เลือก Ask Before Use หรือ Allow All (ต้องยืนยันความเสี่ยง)
4. ให้ Nori ค้นความรู้เก่าผ่าน epiweave_search, epiweave_neighbors, epiweave_history เมื่อมีประโยชน์กับงาน
5. ให้ Nori วิเคราะห์หลักฐานจาก Context/OngoingUnderstanding ที่เข้าถึงอย่างถูกต้อง แล้วเขียนเฉพาะ Claim ที่สมเหตุสมผลด้วย epiweave_record หรือ epiweave_ingest
6. เมื่อเรียกจาก Chat ผ่าน Nori Agent จะ Stamp Group ID และ Session ID จาก Core ไม่ยอมให้โมเดลระบุแหล่งที่มาปลอม
7. ข้อมูลที่ทุก SessionGroup อ่านได้อาจรวมถึงข้อมูลจากกลุ่มอื่น หลีกเลี่ยงนำ Secrets หรือข้อมูลส่วนบุคคลที่ไม่ต้องการเผยแพร่ข้ามกลุ่มเข้าสู่คลัง

MCP Tools ที่มีจริง: epiweave_record, epiweave_ingest, epiweave_search, epiweave_neighbors, epiweave_claim, epiweave_history, epiweave_timeline และ epiweave_stats

## Reset Data ไม่ขึ้นกับสถานะ Nori
- รัน Plugins/EpiWeave/Status-EpiWeave.cmd เพื่อตรวจจำนวนข้อมูล
- รัน Plugins/EpiWeave/Reset-Data.cmd จาก CMD, PowerShell หรือ Windows Explorer ได้แม้ Nori **รันอยู่หรือไม่ได้รันอยู่**
- Reset ใช้ Node จาก Nori/Runtime/node.exe หรือ Nori/Runtime/node/node.exe หรือ Node PATH; พาธ DB เป็น relative ไปที่ Nori/Data/Global/EpiWeave เมื่อไม่ได้กำหนด EPIWEAVE_DATA_DIR
- โปรแกรมถาม **Y หรือ y** เท่านั้น ตัวอื่นยกเลิก ถ้าตอบยืนยันจะลบคลัง Global ทั้งหมด (Entities, Claims, Evidence, Links, Events, Index) ผ่าน SQLite transaction เดียว
- ไม่ลบ Nori SessionGroup, Session, OngoingUnderstanding, Config หรือ Credentials; ไม่ expose Reset เป็น Tool ของ AI
- การ Reset ไม่ใช่ forensic secure erase และไม่ลบข้อมูลต้นทางที่อาจถูกนำเข้าอีกภายหลัง

## สถาปัตยกรรมและความปลอดภัย
- Nori Core: Plugin Discovery, Agent Tool Policy และ per-Group Ask/Allow ที่มีอยู่แล้ว
- EpiWeave Tool Broker: เปิด MCP stdio แบบ Lazy, เตรียม Single-use Ticket, ตรวจ permission revision และ audit event โดยไม่เก็บ raw query/claim
- EpiWeave MCP: Node.js 24 + SQLite WAL/FTS5 อิสระจาก Nori, การค้น/บันทึกผ่าน broker เท่านั้นเมื่อ Group Enabled
- Database อยู่ใน Data/Global/EpiWeave; SessionGroup deletion ไม่มี FK cascade
- ไม่กระทบ Chat Fast Path เมื่อ useTools=false หรือไม่ได้เรียก EpiWeave
- ไม่ใช่ระบบ multi-user sandbox หรือ ACL ราย Claim; เป็น local trusted-user และ Global sharing ตามที่ผู้ใช้ต้องการ

**ยังไม่ได้ทำ:** Automatic harvesting จาก Context/OngoingUnderstanding, อนุมาน graph relations แบบอัตโนมัติ, ตรวจหลักฐานจากภายนอกอัตโนมัติ, Semantic Vector Search, Scientific Research engine. Verification Label เป็นสถานะที่ผู้นำเข้ากำหนด ไม่ใช่การรับรองว่าข้อมูลถูกต้องอย่างแน่นอน

## หลักฐานทดสอบ
- Automated Nori 58/58 ผ่านหลังตั้ง dependency WebAccess ใน Git Worktree; EpiWeave tests เพิ่ม 5 cases
- Real MCP STDIO tool discovery/calls, cross-Group retrieval, Group/Session deletion survival, permission Ask/Allow, stale approval, operator Reset ขณะ Nori Mock App ทำงาน และ offline reset ผ่าน CMD
- ยังต้องทดสอบ Real Ollama UI หลังติดตั้ง build ใหม่บน Nori ที่ใช้งานจริง; ชุดทดสอบใช้ isolated temporary Data folder เพื่อไม่แก้ User Data

## Nori v0.13.0 — Reviewed Knowledge Import
ผู้ใช้สามารถเปิด EpiWeave ใน SessionGroup แล้วคลิก "วิเคราะห์ความรู้จาก OngoingUnderstanding" เพื่อให้โมเดลที่เลือกเสนอ Atomic Claims จาก OngoingUnderstanding ของ **Nori SessionGroup นั้นเท่านั้น** จากนั้นตรวจข้อมูลเดิม เลือกรายการและยืนยันการบันทึกเข้าคลัง Global โดยมนุษย์ก่อนเสมอ ไม่ใช่การนำเข้าอัตโนมัติ ไม่ใช่การอ่าน ChatGPT Context/OngoingUnderstanding ข้ามแอป ไม่ยืนยันว่าข้อมูลที่ AI เสนอถูกต้อง ดู docs/KNOWLEDGE_IMPORT_TH.md

## v0.14.0 — Session Context Knowledge Import
ผู้ใช้สามารถเลือกวิเคราะห์เฉพาะข้อความที่ผู้ใช้ส่งใน Session ปัจจุบันของ Nori ได้โดยไม่ต้องมี OngoingUnderstanding Snapshot. จำกัดช่วงต่อรอบแบบปรับได้ 5/12/20/30 ข้อความและ Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) พร้อมตรวจ Source, เวลา, ความรู้เดิมและยืนยัน Global Sharing ก่อนบันทึก ไม่ใช่การอ่าน ChatGPT Context หรือพิสูจน์ข้อเท็จจริงแบบอัตโนมัติ ดู docs/SESSION_CONTEXT_KNOWLEDGE_TH.md