# Nori v0.47.19 — Role-based Text Execution & Ollama Parallel

## Role Configuration
- Unified (ค่าเริ่มต้น): ใช้โมเดลเดียวตามกระบวนการเดิม ไม่บังคับใช้โมเดลเพิ่ม
- Split Conversation: เลือก Conversation หนึ่งแบบ และ Understanding + Working อีกหนึ่งแบบ ทั้งสองใช้ Core เดียวกัน; ภายใน Understanding + Working มี logical generation lane ร่วมเพื่อจัดคิวตามลำดับ
- Split All Roles: เลือก Provider/Model ของ Conversation, Understanding, Working แยกกันได้ แม้เลือกโมเดลเดียวกันหลายบทบาทก็ได้
- Settings หลักมี Role Configuration Default สำหรับ SessionGroup ใหม่เท่านั้น; Group Settings กำหนดค่าของแต่ละ Group. Subagent Model Execution ยังคงเป็นนโยบายของ Subagent ปกติ ไม่ใช่การแยกบทบาท. Generation Process Scheduler จัดทรัพยากรทั้งระบบ.
- Conversation ใช้ข้อความได้ระหว่าง Understanding หรือ Working โดยขึ้นกับขีดจำกัด Scheduler จริง. สถานะ role, งานค้าง, ผลรายงานจาก Working และรุ่นความเข้าใจมีใน NoriWorking และ Core runtime state. Realtime Voice ยังไม่ได้รองรับในเวอร์ชันนี้.
- ChatGPT-MCP ยังเป็น Main External Intelligence ที่ควบคุม Core ได้ด้วยตัวเองและเรียก native Subagent ตามการตั้งค่า; ไม่ใช่ native model ที่ Nori เรียกประมวลผลเองในบทบาทเหล่านี้.

## Continuity and verification
- Core เก็บ sealed user/assistant/work events แบบ append-only พร้อม ID และลำดับ มอบหมายช่วงคงที่ให้ Understanding เพื่อไม่ให้ข้อความใหม่ระหว่างรอบถูกนับซ้ำหรือตกหล่น. Conversation อ่านความเข้าใจปัจจุบันและเหตุการณ์ที่ยังไม่ถูกครอบคลุม ไม่ส่งประวัติทั้งหมดซ้ำ.
- Working ใช้ Core Chat tickets, ข้อความต้นฉบับของผู้ใช้, lifecycle, effect journal, tools, permissions, readback และ native model provider เดิม. รายงานจากโมเดลไม่ใช่ permission ใหม่และไม่เริ่มงานเดิมซ้ำเพียงเพราะมีผลรายงาน.
- การปรับทิศทางงานระหว่างดำเนินการใช้ live input ของ Core. การหยุดจะหยุด Working อย่างเจาะจงและคง queue ที่พักไว้; งานที่ผลไม่แน่นอนไม่ replay อัตโนมัติ.
- Generation telemetry บันทึกข้อมูลจริงจาก Provider และเวลาที่ Core วัดโดยไม่เรียกโมเดลเพิ่ม. ตัวชี้วัด Work รายละเอียดอยู่ใน Working Session เช่นเดิม.
- ข้อมูล Group เดิมยังใช้ Unified เป็นค่าเริ่มต้นโดยไม่เปลี่ยนโมเดลเดิม; ไม่ย้ายหรือแก้ installation ที่ผู้ใช้กำลังใช้งานโดยอัตโนมัติ.
- ข้อควรทราบ: logical roles จะไม่แซงข้อจำกัดทางกายภาพของ Scheduler/Provider. Native prompts ใน split roles มีขนาดตามความเข้าใจปัจจุบันและช่วง events; ความสามารถของโมเดลเล็กและทรัพยากรเครื่องยังต้องประเมินจากงานจริง. การประมวลผลเสียงจริงเป็นงานต่อยอด.

## Ollama per-model concurrency
- Settings → Generation Process Scheduler → Provider parallel. กำหนด Ollama capacity และ Ollama maximum simultaneous requests per model เช่น 3. ค่าเริ่มต้น 1 รักษาพฤติกรรมเดิม; Provider อื่นยังคงจำกัดคำขอโมเดลเดียวตามนโยบายเดิม. Role lane และ group Single ยังมีผล.
- `UtilityScripts/Restart-Ollama-Parallel.cmd` อ่านค่าที่บันทึกใน Data/Global/model-providers.json และตั้ง OLLAMA_NUM_PARALLEL เฉพาะโปรเซส Ollama Server ใหม่. หากยังไม่เปิดจะ Start; หากเปิดอยู่จะ Restart เฉพาะ listener Ollama ที่ตรวจ executable และ PID ได้จริง. ไม่แก้ global env/ไม่ตั้ง OLLAMA_MAX_LOADED_MODELS; โปรแกรมอื่นที่ใช้ Ollama จะได้รับผลจากการ restart ดังนั้นควรหยุดงานก่อน.
- `Start-Ollama-Parallel-Off.cmd` บังคับ Ollama parallel=1 โดยไม่เปลี่ยน Settings ของ Nori. `Start-Ollama-iGPU-On.cmd` และ `Start-Ollama-iGPU-Off.cmd` ใช้กลไก restart เดียวกันและอ่าน parallel จาก Nori. `Stop-Ollama.cmd` หยุด local Ollama ที่ตรวจยืนยันแล้ว; ไม่หยุดโปรแกรมอื่น. Stop-Nori ไม่หยุด Ollama ภายนอก.
- หากใช้ Ollama Server บนเครื่องอื่น ให้ตั้ง OLLAMA_NUM_PARALLEL ตอนเปิด server ที่เครื่องนั้นตามจำนวนทรัพยากรจริง; Nori ไม่สามารถเปลี่ยน env ของ remote process ที่กำลังทำงานได้.

## Preliminary real local evidence
On the user's Windows machine, a controlled short probe with three Qwen 4B names sharing the same model digest (2,048 context, max 64 output tokens, unload after sample) admitted three native requests within ~3 ms and completed all within 7.3 s including initial loading. Ollama /api/ps sampling observed at most one loaded model entry (~2.84 GiB). This is a short test, not proof of three physically distinct model instances or full long-running task performance. Actual local HTTP test additionally exercised a separate Working model through a real file write and readback, exact Core ticket, and delivered result to Main.
