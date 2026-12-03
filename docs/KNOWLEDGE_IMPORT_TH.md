# Nori v0.13.0 — นำความเข้าใจไปสู่คลังความรู้ (Reviewed Knowledge Import)

## แนวคิด
การบันทึก OngoingUnderstanding แตกต่างจากการบันทึก Knowledge Graph:
- OngoingUnderstanding ของ Nori บันทึกภาพรวมความเข้าใจและข้อเท็จจริงที่ผู้ใช้หรือเครื่องมือรายงาน **ต่อ SessionGroup** โดยมี Revision History
- EpiWeave เป็นคลังความรู้ **Global เดียวต่อ Nori installation** ซึ่งทุกกลุ่มที่เปิดใช้ EpiWeave สามารถค้นข้อมูลที่เคยนำเข้าได้ แม้ลบ Session หรือ Group ต้นทางแล้ว
- ข้อมูลใน OngoingUnderstanding เป็นเพียงข้อมูลต้นทางที่อาจผิดหรือหมดอายุ ความเชื่อมั่นไม่ได้พิสูจน์ว่าถูกต้อง และการอนุมัติให้นำเข้าไม่ใช่การรับรองความจริง

## การใช้งานแบบ Preview → Review → Apply
1. เปิด Nori เลือก SessionGroup ที่มีข้อมูล OngoingUnderstanding บันทึกอยู่แล้ว
2. เลือก AI Model สำหรับ Chat ซึ่ง Ollama local สามารถใช้งานได้
3. เข้าเมนู Plugins → เปิด EpiWeave ในกลุ่มนี้; OngoingUnderstanding ต้องไม่ถูกปิด
4. กด **วิเคราะห์ความรู้จาก OngoingUnderstanding** แล้วอนุญาตให้วิเคราะห์เมื่อระบบถาม
5. AI อ่านเฉพาะ Evidence, Decisions และ Requirements จาก Current Understanding (สูงสุด 12 รายการต้นทาง) เพื่อเสนอ Atomic Claims สูงสุด 10 รายการ ไม่มีการเขียน EpiWeave ในขั้นนี้
6. อ่าน Subject / Predicate / Object ของแต่ละ Claim และข้อความต้นฉบับที่ใช้เป็นหลักฐาน พร้อมรายการความรู้เดิมที่ค้นพบ (ห้ามถือว่าคล้ายกันแปลว่าขัดแย้งแน่นอน)
7. ติ๊กเลือกเฉพาะ Claim ที่ต้องการ; ติ๊กยืนยันว่าต้องการบันทึกลงคลังความรู้ Global ที่ทุก SessionGroup เปิดอ่านได้ แล้วกด **บันทึกความรู้ที่เลือก**
8. ระบบตรวจ OngoingUnderstanding Revision / Hash, Permission Revision และการเปลี่ยนแปลงฐานความรู้ Global อีกครั้งก่อนบันทึกแบบ Atomic Batch; หากมีการเปลี่ยนแปลง ต้องสร้าง Preview ใหม่

ไม่มีการนำเข้าความรู้โดยอัตโนมัติทุกครั้งที่ส่ง Chat และไม่จำเป็นต้องเปิด MCP ขณะสนทนาทั่วไป

## มาตรการรักษาความหมายและหลักฐาน
- Model ส่งเพียง sourceIndex + subject/predicate/object; ไม่สามารถกำหนด Verification, Confidence, Source หรือ Evidence เองในขั้นตอนนำเข้าผ่าน UI ได้
- ทุก Claim ที่นำเข้ารุ่นนี้ถูกระบุเป็น **reported**, confidence เป็น null และเชื่อม sourceRef ของ OngoingUnderstanding Revision พร้อม original excerpt; ไม่เปลี่ยนเป็น verified แม้ Model ตอบว่า verified
- Decisions และ Requirements เป็นข้อมูลเชิงข้อกำหนด/การตัดสินใจ ไม่ใช่ความจริงทั่วโลก: ระบบบันทึกในความสัมพันธ์ **SessionGroup UUID → hasDecision / hasRequirement → ข้อความเดิม**
- Existing Claims ที่แสดงเป็นรายการให้มนุษย์เทียบ ไม่สร้างความสัมพันธ์ contradicts/supersedes โดยไม่มีหลักฐาน
- มี deterministic dedupeKey เมื่อข้อมูลต้นทางและ Triple เดิมนำเข้าซ้ำ; single-use Preview Token มีอายุ 10 นาที
- การเปลี่ยนแปลง Source Revision, Plugin Permission, Global Knowledge Events หรือ Reset Generation จะทำให้ Apply ของ Preview เก่าถูกปฏิเสธ
- การอนุญาตให้บันทึกเป็นการยอมรับการแชร์ข้อมูลข้ามทุก SessionGroup **ไม่ใช่การรับรองความถูกต้องทางวิทยาศาสตร์**

## ขอบเขตของรุ่นนี้
- อ่านได้เฉพาะ **OngoingUnderstanding ที่อยู่ใน Nori SessionGroup ปัจจุบัน** ไม่ได้อ่าน ChatGPT Context หรือ OngoingUnderstanding plugin ที่เชื่อมอยู่กับ ChatGPT ผ่านบัญชีโดยตรง
- ยังไม่สกัดจาก Chat History/Context อัตโนมัติ และไม่ได้อาศัย Semantic Embeddings หรือระบบ Fact Checking อัตโนมัติ
- ไม่มีข้อมูล Credentials/Secrets filter ที่รับประกันได้ 100% ข้อมูลที่อาจเป็นความลับต้องถูกผู้ใช้ตรวจและไม่เลือกนำเข้าก่อนยืนยัน Global Sharing
- ข้อมูลที่เป็น Hypothesis หรือ Report อาจไม่ถูกต้อง; การตัดสินใจสำคัญต้องตรวจหลักฐานเดิมอีกครั้ง
- ปุ่ม Reset-Data.cmd ยังคงเป็นการล้างคลังกลางทั้งหมดโดย Operator ไม่อยู่ใน Tool API ของ Agent และไม่กระทบ OngoingUnderstanding

## API ที่ทดสอบ
- POST /api/groups/:id/plugins/EpiWeave/import-preview — Body: {"model":"<available ollama model id>"}; คืน Preview ที่มี token, claims, related existingClaims, sourceRevision, expiry
- POST /api/groups/:id/plugins/EpiWeave/import-apply — Body: {"token":"<preview token>","selected":[0],"acknowledgedGlobalSharing":true}; บันทึกเฉพาะรายการที่เลือก
- กลุ่มอื่นไม่สามารถใช้ Preview Token ข้ามกลุ่มได้; Token ใช้ได้เพียงครั้งเดียวเมื่อดำเนินการจริง
- API localhost-only, origin restrictions ของ Nori Core ตามเดิม; UI จะไม่เขียนโดยไม่มีการติ๊กเลือกและยืนยัน

## ทดสอบที่ตรวจสอบได้
- node --test tests/knowledge-ingestion.test.js (การเสนอ/อนุญาต/บันทึก/ปฏิเสธ stale/ห้าม forge verified/ป้องกัน duplicate และการเปลี่ยน Knowledge)
- node --test tests/*.test.js (Core regression)
- Node tests/live-knowledge-ingestion-ui-smoke.js ผ่าน Chromium ในโฟลเดอร์ Runtime/Browsers โดยใช้ Mock Ollama และฐานข้อมูลชั่วคราว ไม่แก้ข้อมูลผู้ใช้

## คำเตือนการอ้างอิงที่ไม่ตรงต้นทาง (Lexical Grounding Heuristic)
ระบบตรวจคำภาษาอังกฤษในชื่อ Subject/Object ที่ Model เสนอเทียบกับข้อความต้นทางแบบง่าย หากพบคำสำคัญที่ **ไม่ปรากฏตรงในข้อความต้นทาง** จะแสดงคำเตือน ⚠ และให้ผู้ใช้ตัดสินใจเองว่าจะรับหรือไม่ วิธีนี้ช่วยจับข้อผิดพลาดง่าย ๆ เช่น microphone ถูกเปลี่ยนเป็น microwave แต่ไม่สามารถตรวจความจริงเชิงความหมายได้ทั้งหมด และอาจเตือนผิดเมื่อต้นทางกับคำที่เสนอเป็นคำพ้อง การสรุป หรือภาษาอื่นที่ไม่ได้แบ่งคำในแบบเดียวกัน

ข้อควรจำ: ไม่มีคำเตือน **ไม่ได้** หมายความว่าข้อความนั้นได้รับการพิสูจน์แล้ว และมีคำเตือน **ไม่ได้** แปลว่าข้อความนั้นผิดแน่นอน

## v0.14.0 — Session Context Knowledge Import
ผู้ใช้สามารถเลือกวิเคราะห์เฉพาะข้อความที่ผู้ใช้ส่งใน Session ปัจจุบันของ Nori ได้โดยไม่ต้องมี OngoingUnderstanding Snapshot. จำกัดช่วงต่อรอบแบบปรับได้ 5/12/20/30 ข้อความและ Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) พร้อมตรวจ Source, เวลา, ความรู้เดิมและยืนยัน Global Sharing ก่อนบันทึก ไม่ใช่การอ่าน ChatGPT Context หรือพิสูจน์ข้อเท็จจริงแบบอัตโนมัติ ดู docs/SESSION_CONTEXT_KNOWLEDGE_TH.md