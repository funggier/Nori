# Nori v0.22.0 — Automatic Safe Context Rollover (ภาษาไทย)

> เอกสารนี้เป็นพฤติกรรมย้อนหลังของ v0.22. ตั้งแต่ v0.23 เป็นต้นไป ค่าเริ่มต้นเป็น ON และใช้ Context จริงจาก Ollama เมื่อมีข้อมูล ดู [คู่มือ v0.23](AUTO_ROLLOVER_DEFAULT_TH.md).

## สิ่งที่เพิ่มจาก v0.21.0
เมื่อผู้ใช้ **เปิดใช้งานด้วยตัวเอง** Nori สามารถให้ Ollama สรุปบริบทหลังจากคำตอบเสร็จ แล้วสร้าง Session ใหม่ที่ว่างโดยไม่ต้องกดตรวจสรุปและยืนยันใหม่ทุกครั้ง **เฉพาะกรณีที่ปลอดภัยตามเงื่อนไข** ไม่ใช่การอนุญาตให้ AI ทำ Durable Task หรือเรียก Tool อย่างอิสระ.

ค่าเริ่มต้นสำหรับทุก Session **ปิด (OFF)**. Nori ไม่เปิดเองเมื่อเริ่มโปรแกรม/อัปเกรด/เกิด Session ใหม่ที่ไม่ได้ส่งต่อจากโหมดที่เคยเลือก.

## วิธีตั้งค่าในหน้าเว็บ
1. เปิด Session ที่ต้องการ, **ปิด Agent Tools** ก่อน และกำหนด **Context Window** เป็นค่าที่ต้องการในปุ่ม Context (เช่น 4096, 8192 หรือ 16384); บันทึก.
2. ตรวจสอบว่า SessionGroup **ไม่มี Durable Task** และ Session นั้น **ไม่เคยใช้งาน Agent Tools** มาก่อน. ถ้ามีงาน Task/Tool ให้ใช้ Safe Rollover แบบตรวจทานจาก v0.21 แทน.
3. เปิด **Context → Enable Automatic Rollover** แล้วอ่านและยืนยันหน้าต่างอนุญาต. ระบบจดจำว่าได้อนุญาตการย้าย Session แบบมีเงื่อนไขไว้.
4. สนทนาตามปกติ Nori จะตรวจ **Prompt Tokens ที่ Ollama รายงานจริงหลังจบการตอบ** เทียบกับ Context Window ที่ร้องขอ. เมื่อถึง **85%** และผ่านกฎความปลอดภัยจะเริ่มสร้าง AI Summary โดยไม่เรียก Tool, สร้าง Session ใหม่ที่ว่าง แล้วหน้าเว็บจะเปิด Session ใหม่นั้นเอง.
5. โหมด Auto Rollover **สืบทอดไปยัง Session ใหม่ที่สร้างโดยโหมดนี้** แต่ปิดลงใน Session ต้นทางทันทีหลังส่งต่อสำเร็จ. สามารถเลือก **Disable Automatic Rollover** ได้ใน Context ของ Session ปัจจุบัน.

## เงื่อนไขที่ต้องผ่านทุกข้อ
- ผู้ใช้เปิดโหมดด้วยการยืนยันที่ชัดเจน; Context Window ต้องกำหนดเป็นตัวเลข; Tools ต้อง OFF
- **SessionGroup ไม่มี Durable Task เลย**; Session ไม่มี Task ที่เชื่อมอยู่หรือประวัติ Agent Tool Call/Proposal; หากมี Tool History ให้ใช้ Handoff ปกติแทน
- Chat Turn ล่าสุดต้อง **สำเร็จ** และมี Checkpoint ตรงกับ Assistant Message ID ล่าสุด
- Ollama ส่ง **Native Prompt Usage** สำหรับโมเดลเดียวกับ Chat ปัจจุบันและค่ามากกว่าหรือเท่ากับ 85% ของ Context Window ที่ร้องขอ; **ค่าประมาณ UTF-8 ไม่ใช้เป็นเหตุเริ่มอัตโนมัติ**
- มีข้อความผู้ใช้อย่างน้อย 2 ข้อความในหน้าต่าง 24 ข้อความล่าสุด และไม่มีข้อความที่ต้องตัดความยาวในหน้าต่างเพื่อส่งให้โมเดล
- แหล่งข้อมูล Session/Group Goal/Config ไม่เปลี่ยนขณะที่สรุป; ถ้าผู้ใช้ปิด Auto Rollover ขณะกำลังสรุป ระบบจะหยุดการย้าย ไม่มีการสร้าง Session ใหม่
- Model Summary ต้องเป็น JSON ที่ถูกต้อง, Source Message IDs มีอยู่จริงพร้อมข้อความ User และผ่านตัวกรองรูปแบบข้อมูลส่วนบุคคลเบื้องต้น
- ไม่มี Chat/Planning/Understanding หรือ Rollover อื่นทำงานร่วมกันในกลุ่ม

## ความปลอดภัยและการกู้คืน
- ระบบ **ไม่เรียก Tools, ไม่คัดลอก Tool Actions/Approvals, ไม่เริ่ม Durable Task, ไม่เขียน EpiWeave และไม่เปลี่ยน Permission** จากการส่งต่อ
- Summary มาจาก AI **ยังไม่ได้ตรวจทานและยังไม่ใช่หลักฐานว่าข้อมูลถูกต้อง**. Metadata ระบุ `model_generated_opt_in_auto`, `operator_prior_opt_in` และ Message IDs ที่อ้าง.
- หากโมเดลผิดพลาดหรือข้อมูลเปลี่ยน จะบันทึก Failed/Skipped ให้ตรวจสอบใน API แล้ว **ไม่สร้าง Session ใหม่**. โหมดเปิดอยู่ต่อได้เพื่อพยายามกับ Chat Turn ใหม่ที่สำเร็จในอนาคต; **ไม่ retry อัตโนมัติสำหรับข้อความเดิม**
- หาก Nori ปิดระหว่างสร้าง Summary ระบบไม่ Replay งานเมื่อเริ่มโปรแกรมครั้งใหม่; สถานะเดิมแสดง Interrupted และผู้ใช้ใช้ Session เดิมได้ต่อ.
- หากผู้ใช้สั่งปิด Auto Rollover ระหว่างโมเดลกำลังสรุป ระบบจะปฏิเสธ Commit เพราะ Session Revision/Opt-In เปลี่ยน.
- เมื่อเปิดเว็บอีกครั้ง Session ใหม่ยังมีอยู่ และผู้ใช้ยังเปิด Session เดิมอ่านย้อนหลังได้.
- การรายงาน Token เป็นจำนวนที่ Ollama ส่งจริง **แต่ไม่ได้รับรองว่าขนาด Context ที่ร้องขอคือขนาดที่โมเดลใช้ได้จริง**. ต้องตั้งค่าและทดสอบตามโมเดล.

## APIs (localhost only)
- `GET /api/groups/{gid}/sessions/{sid}/auto-rollover` คืน `settings`, `status`, และ `eligibility`
- `PUT /api/groups/{gid}/sessions/{sid}/auto-rollover` ส่ง `{enabled:true,expectedRevision:0,model:"qwen3.5:4b",acknowledgedUnattended:true}`; ต้องไม่มี Tasks/Tool History และ Tools OFF
- ปิดด้วย `PUT` ส่ง `{enabled:false,expectedRevision:<revision ล่าสุด>}` แม้กำลังสรุปอยู่ก็ปิดเพื่อยกเลิกการส่งต่อได้
- API Manual Safe Rollover `/rollover/preview` และ `/rollover/commit` ยังคงต้องตรวจทานก่อนสร้าง Session และใช้งานร่วมกับ Task แบบเดิมได้

## ข้อจำกัด
v0.22 ยังไม่ได้อนุญาตให้สลับ Session ที่มี Durable Task/Tool Actions หรือไม่ใช่การทำ Automatic Compaction ภายใน Session เดียว. ไม่กู้ SessionGroup ที่ผู้ใช้เคยลบ และไม่ดูดประวัติ ChatGPT ภายนอกโดยอัตโนมัติ. รูปแบบ Email/Token Filter เป็นเพียงมาตรการเบื้องต้น ไม่ใช่ DLP.
