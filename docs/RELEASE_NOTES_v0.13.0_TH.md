# Nori v0.13.0 — Reviewed Knowledge Import (EpiWeave)

วันที่ 3 ธันวาคม 2026

## ความสามารถใหม่
- เพิ่มหน้าควบคุม **วิเคราะห์ความรู้จาก OngoingUnderstanding** ในหน้า Plugins / EpiWeave ของ Nori
- ใช้ Ollama local Model ที่ผู้ใช้เลือกเพื่อสกัดข้อเท็จจริงเชิงสัมพันธ์จาก Evidence, Decisions และ Requirements ที่มีอยู่จริงใน **Nori OngoingUnderstanding ของ SessionGroup ปัจจุบัน** เท่านั้น
- แสดง Preview ของ Atomic Knowledge Claims, Source Excerpt, Verification State และ Existing Claims ที่เกี่ยวข้องก่อนบันทึก
- ต้องเลือก Claim รายการที่ต้องการ และติ๊กยืนยันให้เผยแพร่เข้า Global Knowledge ข้ามทุก SessionGroup
- สถานะของข้อมูลที่นำเข้าเป็น reported และ confidence=null ทั้งหมด ไม่ให้ AI ประกาศ verified เอง; Decisions/Requirements ถูกเก็บเป็นความสัมพันธ์กับ SessionGroup ต้นทาง ไม่ใช่ข้อเท็จจริงสากล
- มีการตรวจ Revision/Hash ของ OngoingUnderstanding, Permission Revision ของ Plugin และ Global Event/Reset Generation ก่อน Apply
- เพิ่ม Lexical Grounding Warning ตรวจคำอังกฤษใน Subject/Object ที่ไม่พบตรงในหลักฐาน (เป็นคำเตือน ไม่ใช่ Fact Checker) จากการทดสอบจริงพบ Model สลับ microphone เป็น microwave
- ใช้ Atomic Batch + DedupeKey กันความรู้ซ้ำเมื่อผู้ใช้ Import สิ่งเดิม และ Preview Token ใช้ได้ครั้งเดียวภายใน 10 นาที
- ยังรักษาเส้นทาง Chat ปกติอย่างเดิม EpiWeave MCP เปิดแบบ Lazy เมื่อเรียกจริงเท่านั้น

## การทดสอบ
- Integration tests แบบ Mock Model และฐานข้อมูล SQLite จริง มีการตรวจความถูกต้องของ import, permission, stale source, global changes, dedupe และ cross-group knowledge
- การทดสอบ UI ด้วย Chromium headless ผ่าน workflow Preview → เลือก → Consent → Import → ค้นจากอีก Group ผ่านจริง
- Portable package รวม Browser Runtime/Node.js โดยไม่รวม Data ของผู้ใช้

## ข้อจำกัด
- ไม่ใช่ระบบ Import จาก ChatGPT/OngoingUnderstanding ของ ChatGPT โดยตรง และยังไม่ดึง Chat Context/History อัตโนมัติ
- ไม่สามารถรับรองความถูกต้องของข้อมูลจาก AI หรือ Model ได้ ต้องตรวจเนื้อหาก่อนนำเข้าและค้นหลักฐานหากนำไปใช้กับงานสำคัญ
- ไม่มี ACL ความรู้ราย SessionGroup: ทุก Group ที่ Enabled EpiWeave ใช้ Global DB เดียวกันตามเป้าหมายที่กำหนด
- ข้อมูล Global EpiWeave และ OngoingUnderstanding เดิมต้องไม่ถูกลบเมื่อติดตั้งหรือย้ายโปรแกรม

คู่มือ: docs/KNOWLEDGE_IMPORT_TH.md และ docs/EPIWEAVE_TH.md