# Nori v0.14.0 — สกัดความรู้จาก Session Context อย่างมีการตรวจทาน

## วัตถุประสงค์
Nori สามารถเสนอความสัมพันธ์แบบ Atomic Knowledge Claims จากข้อความที่ **ผู้ใช้ส่งหรือคำตอบ AI ที่เสร็จสมบูรณ์ใน Session ของ Nori ที่เลือกอยู่** ได้ (ส่วนคำอธิบายการเลือกเฉพาะผู้ใช้ด้านล่างเป็นพฤติกรรมเดิมของ v0.14.0; ดูส่วนเพิ่มเติม v0.15.0 ท้ายเอกสาร) โดยไม่จำเป็นต้องรอให้ OngoingUnderstanding สรุปก่อน และยังคงให้มนุษย์ตรวจทานก่อนบันทึกลง EpiWeave Global Knowledge Store

**ไม่ใช่** การอ่าน ChatGPT Context หรือ OngoingUnderstanding ของ ChatGPT ที่เชื่อมกับบัญชีผู้ใช้โดยตรง รุ่นนี้เข้าถึงเฉพาะข้อความใน Nori Session เท่านั้น

## วิธีใช้
1. เลือก SessionGroup และ Session ของ Nori ที่ต้องการ (ต้องไม่อยู่ระหว่างการตอบ Chat)
2. เข้า Plugins → Enable EpiWeave ของ Group นี้; สำหรับโหมด Session Context ไม่ต้อง Enable OngoingUnderstanding
3. เลือก Ollama Model ใน Chat และเปิด Plugins → EpiWeave
4. ตั้ง **จำนวนข้อความผู้ใช้ต่อรอบ** เป็น 5 / 12 (ค่าเริ่มต้น) / 20 / 30
5. ช่อง **ข้ามข้อความผู้ใช้ล่าสุด** ใช้เลือกช่วงก่อนหน้านั้น เช่น 0=ข้อความใหม่ล่าสุด, 12=ข้าม 12 ข้อความผู้ใช้ล่าสุด เพื่ออ่านช่วงเก่ากว่า จากประวัติ Session ทั้งหมด (กรองตามประเภทที่เลือก) และ Offset 0–100000
6. กด **วิเคราะห์ข้อความจาก Session ปัจจุบัน** แล้วอนุญาตให้ส่งข้อความช่วงที่เลือกไปยัง Ollama ที่กำหนดค่าไว้
7. อ่าน Preview พร้อม Subject/Predicate/Object, ต้นทางจาก User, คำเตือนคำที่ไม่พบในข้อความ และรายการความรู้เดิมที่เกี่ยวข้อง
8. ติ๊กเลือกเฉพาะ Claims ที่ต้องการ และติ๊กยืนยันว่า EpiWeave เป็นฐานความรู้ **Global ร่วมกันทุก SessionGroup** ก่อนกดบันทึก

ไม่มีการนำเข้าอัตโนมัติทุกครั้งที่ส่งข้อความ Chat หรือทุกครั้งที่โมเดลตอบ การสร้าง Preview ไม่เขียนข้อมูลลง EpiWeave

## แหล่งหลักฐานและขอบเขตความถูกต้อง
- Nori อ่าน messages.jsonl ผ่าน Core Storage ของ Session ที่อยู่ใน Group ที่ระบุ โมเดลไม่ได้เลือก Source ID เอง
- เลือกเฉพาะข้อความ role=user ที่ไม่อยู่สถานะ error/interrupted/pending และมี Message ID/เวลาจาก Core จริง
- ข้อความ Assistant, Tool Calls, Tool Outputs และ System Prompts **ไม่ใช้เป็นหลักฐานต้นทางของรุ่นนี้**
- User Message เป็นเพียง **คำกล่าวอ้างที่ผู้ใช้รายงาน** ไม่ใช่การพิสูจน์จริง; Claim ที่นำเข้ามี verification=reported, confidence=null แม้ Model ขอให้ตั้ง verified
- Provenance เชื่อม Group ID, Session ID, Message ID, hash ของข้อความ, เวลาที่ส่งข้อความ (Evidence observedAt) และ excerpt ของต้นทาง ไม่สมมติ ValidFrom/ValidTo ของข้อเท็จจริงเอง
- หากลบ Session/Group หลังจาก *บันทึก EpiWeave แล้ว* Knowledge และ Evidence ที่บันทึกไว้จะยังอยู่ใน Global DB แต่ไฟล์ต้นทางอาจอ่านไม่ได้อีกเมื่อถูกลบ
- คำเตือนศัพท์ (Lexical Grounding Warning) เป็นเพียงตัวเทียบคำอังกฤษกับข้อความต้นทางอย่างง่าย **ไม่ใช่ Fact Checker**

## มาตรการป้องกัน
- Preview Token ใช้ได้ 10 นาที และผูกกับ Group จริง
- ไม่รับ Token ข้าม Group, ไม่รับ Session ต่าง Group หรือ Session ที่ถูกลบ/กำลังทำงาน
- เมื่อมีข้อความใหม่ Source Fingerprint จะเปลี่ยนและไม่ยอมให้ Apply จาก Preview เดิม
- เมื่อ Global Knowledge, Reset Generation หรือ Plugin Permission Revision เปลี่ยน ต้อง Preview ใหม่
- ต้องติ๊กเลือก Claims และยืนยัน Global Sharing ก่อนบันทึกแบบ Atomic Batch พร้อม DedupeKey
- ยังไม่มีระบบตรวจจับ Secrets/ข้อมูลส่วนบุคคลได้สมบูรณ์ ผู้ใช้ต้องตรวจข้อความก่อนเลือกบันทึกข้ามกลุ่ม

## API
POST /api/groups/:gid/plugins/EpiWeave/import-preview
Body: {"model":"<Ollama model>","source":"session_context","sessionId":"<Session UUID>","maxMessages":12,"offset":0}

POST /api/groups/:gid/plugins/EpiWeave/import-apply
Body: {"token":"<single-use token>","selected":[0],"acknowledgedGlobalSharing":true}

การใช้ Import ผ่านหน้า UI เป็นการกระทำโดยผู้ใช้ ไม่ได้เปิดสิทธิ์ให้ Agent ใช้เครื่องมืออื่นโดยอัตโนมัติ. EpiWeave Tool Permission เป็น Ask/Allow แยกต่างหาก. Reset-Data.cmd ยังไม่ถูก expose เป็น AI Tool

## ทดสอบ
- node --test tests/context-knowledge-ingestion.test.js
- node --test tests/*.test.js
- node tests/live-context-knowledge-ui-smoke.js (ต้องมี Chromium Runtime)
- node tests/live-context-knowledge-ollama-smoke.js qwen3.5:0.8b (ทดลองจริงโดยใช้ Context สังเคราะห์และ Preview อย่างเดียว)
- scripts/Test-Portable-Relocation.ps1 สำหรับทดสอบ ZIP ที่แตกและย้ายพาธ โดยใช้ Node.js ที่บรรจุใน ZIP

## ข้อจำกัด
อ่านหน้าต่างข้อความที่เลือกจากประวัติ Session ทั้งหมด โดยสแกนไฟล์ย้อนจากท้ายเป็นช่วงและใช้หน่วยความจำจำกัด (แต่เวลาสแกนแปรตามขนาด Session) และยังไม่มี Semantic Fact Check, Auto contradiction/supersedes หรือ Evidence Reliability Scoring. พารามิเตอร์ขนาด Batch มีไว้จำกัดบริบทที่ส่งเข้าโมเดลและให้ผู้ใช้เลือกช่วง ไม่ได้ลดขีดความสามารถของระบบตามฮาร์ดแวร์ปัจจุบัน.

ดู docs/KNOWLEDGE_IMPORT_TH.md สำหรับโหมด OngoingUnderstanding และ docs/EPIWEAVE_TH.md สำหรับคลัง Global

## เพิ่มเติมใน v0.15.0 — แหล่งข้อมูลจากคำตอบ AI
เดิม v0.14.0 อ่านเฉพาะข้อความผู้ใช้ รุ่น v0.15.0 เพิ่มตัวเลือกอ่านเฉพาะคำตอบ AI ที่เสร็จสมบูรณ์หรืออ่านทั้งสองฝ่ายแบบตั้งใจเลือก; ไม่มีการเก็บคำตอบ AI ลงคลังโดยอัตโนมัติ. คำตอบ AI ไม่ได้ถือเป็นหลักฐานพิสูจน์ความจริง ระบบเก็บ Provider/Model ที่มีอยู่และลิงก์ที่ปรากฏโดยแสดงว่า **ยังไม่ตรวจสอบ** และไม่ใช้ Tool Outputs เป็นหลักฐานตรง. อ่านคู่มือ docs/AI_ANSWER_KNOWLEDGE_TH.md