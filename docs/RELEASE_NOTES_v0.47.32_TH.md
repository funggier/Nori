# Nori v0.47.32 — LiveTalk & LiveAgent

วันที่ 2 มกราคม 2027

## สิ่งที่เพิ่มและปรับปรุง
- **Normal:** พิมพ์หรือใช้ Voice Input ถอดเสียงเป็นข้อความฉบับร่างก่อนกดส่ง; ใช้ Role Configuration เดิม
- **LiveTalk:** สำหรับ Role Configuration สองหรือสามโมเดล รองรับ STT + TTS แบบเดิม และโหมด native STS (speech-to-speech) ซึ่งใช้โมเดลเสียงแทน Conversation; Supervisor และ Worker ยังคงควบคุมงานตาม Core
- **LiveAgent (experimental):** สำหรับ Unified / หนึ่งโมเดล ใช้โมเดลเสียงตัวเดียวสำหรับถอดเสียง, คิด ทำงานและเรียกเครื่องมือผ่าน Unified Core เดิม, และอ่านผลเป็นเสียง. งานที่ต้องใช้เครื่องมือมีหลายรอบการประมวลผล; ไม่อ้างว่าเป็นการประมวลผลรอบเดียว. ไม่มี Supervisor หรือโมเดล STT/TTS แยก การประมวลผลเป็นลำดับ; ระหว่างทำงานจอแสดง Working (mic waiting) จนพร้อมรับเสียง. การหยุดไมค์ไม่หยุดงานที่รับไว้แล้ว.
- เลือก LiveTalk/LiveAgent จาก Normal ได้ก่อนเลือก Provider รวมกรณี ChatGPT-MCP; คืนค่า Provider เดิมเมื่อกลับ Normal. การเปิดไมค์ขึ้นกับ Role Configuration, รุ่นโมเดลที่รองรับและ HTTPS/localhost.
- Read Aloud กับ STT + TTS LiveTalk ตั้งค่าเสียงอิสระ แต่ถ้าเลือกโมเดลเดียวกันใช้ Worker ที่โหลดอยู่ร่วมกันอัตโนมัติ; ไม่โหลดซ้ำเพียงเพราะเลือก Voice อื่น.
- LocalPython ไม่จองตัวอักษรไดรฟ์ที่ไม่มี mapping แต่ยังมี process โมเดลเดิมอ้างถึง ป้องกันการชนกับ Nori การติดตั้งอื่นขณะใช้โมเดลร่วมกัน.
- ไอคอนอ่านข้อความอยู่ด้านหน้าข้อความ โทนขาวเทาแบบเรียบ; ปรับ metadata ความสามารถของ NoteScript และคำตอบจาก Conversation/Supervisor ให้ตรงหน้าที่จริง.

- Portable Build ตรวจและรวม Node.js 24.18.0 + npm/npx 11.16.0 ตาม SHA-256 manifest โดยอัตโนมัติ พร้อมทดสอบ npm แบบ offline และ Workspace ก่อนสร้าง ZIP; ไม่ต้องพึ่ง npm ที่ติดตั้งบนระบบปลายทาง
- แก้ Windows Execution Workspace ที่ npm ค้างเมื่อ TEMP ซ้อนลึก: ย้ายเฉพาะ Temp ของงานใหม่ให้อยู่ใต้ Session โดยตรง ส่วน HOME, npm cache/config/prefix และไฟล์เดิมอยู่ที่เดิม ไม่ใช้ drive alias หรือเปลี่ยนสภาพแวดล้อมของ Windows
- ปรับ portable lifecycle smoke ให้ตรวจการเขียน Memory ผ่าน Core-managed MCP และยืนยันข้อมูลหลังย้ายโฟลเดอร์ โดยไม่เปิด direct write API ที่ถูกปิดไว้

## ทดลองโมเดล Native Audio
โมเดลและเซิร์ฟเวอร์แยก ไม่แนบ binary/weights ใหม่ใน ZIP ของ Nori. ตัวที่ผ่านการทดลองคือ [LFM3-Audio-2B GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) (Q4_K_M และ mmproj ที่ตรงกัน) กับ [llama.cpp b11960](https://github.com/ggml-org/llama.cpp/releases/tag/b11960) Windows CPU. อ่านเงื่อนไขลิขสิทธิ์ upstream ก่อนดาวน์โหลดหรือใช้งาน.

ตัวอย่างเปิด runtime แยกใน localhost:
~~~powershell
llama-server.exe -m "LFM3-Audio-2B-Q4_K_M.gguf" --mmproj "mmproj-LFM3-Audio-2B-Q4_K_M.gguf" --host 127.0.0.1 --port 19847 -c 16384 -t 4 -np 1 --jinja
~~~
ปรับ path ตามที่ดาวน์โหลดจริง. ใช้ context 16K สำหรับ LiveAgent ที่มี Core และ tool schema; 4K ไม่พอเมื่อใช้เครื่องมือเต็มชุด. ตั้งค่า Nori: Settings > LiveTalk > STS > endpoint http://127.0.0.1:19847 > Refresh native models > เลือกโมเดลจริง. เปิด Enable LiveTalk หรือ Enable LiveAgent ตามที่ต้องใช้. Native STS อาจถอดข้อความผู้ใช้ด้วย pass แยกของโมเดลเดียวหลังตอบเสียง เพื่อบันทึกให้ Supervisor. ภาษาอังกฤษผ่านการทดลอง; ไม่อ้างว่ารองรับเสียงภาษาไทย. LiveAgent เป็นความสามารถทดลองและคุณภาพการทำงานขึ้นกับโมเดล. Nori ไม่หยุด runtime ที่ผู้ใช้เปิดแยกเอง เหมือน Ollama; Stop-Nori ยังคงปิดทุก process ที่ Nori เป็นเจ้าของ.

## ModelLists และความเข้ากันได้
[ModelLists](https://github.com/funggier/ModelLists) แยกแหล่งโมเดลและเงื่อนไขสิทธิ์. ยังไม่รวม Typhoon 2 Audio 8B; ต้องวิจัย Runtime CPU/Intel ในโปรเจกต์แยกภายหลัง. สำรอง Data หลัง Stop-Nori ก่อนย้ายไปโฟลเดอร์รุ่นใหม่. Runtime v0.47.31 เดิมของผู้ใช้ไม่ถูกแก้ไข.

## ผลทดลองโมเดลจริงบน Windows CPU
- LiveTalk STS: รับคำถามเลขคณิตจากไฟล์เสียงจริง ตอบด้วยเสียงและข้อความ ส่ง transcript ทั้งสองเข้า Core และ Supervisor จำลองโดยไม่เรียก Conversation ซ้ำ.
- LiveAgent: รับคำสั่งเสียง `Please list the files in the current folder using the list directory tool and tell me their names.`; โมเดล LFM3 ตัวเดียวทำ Understanding Analysis, เรียก Tool Broker `LocalComputer/list_directory` ที่อ่านไฟล์จริงในโฟลเดอร์ QA (`blue-lighthouse.txt`), รับผลสำเร็จและตอบผลเป็นเสียง PCM 24 kHz. ใช้ context 16K, 4 CPU threads; รอบ Core ประมาณ 1.4 นาที และเสียงออกหลังงานเสร็จ. ทดสอบ lease ยังอยู่แม้รอบทำงานยาวกว่า 30 วินาที. การทดสอบนี้ใช้ขอบเขตอ่านอย่างเดียวที่แยกจากข้อมูลผู้ใช้.

หมายเหตุการทดสอบ: สคริปต์ UI เชิงประวัติ `live-conversational-autonomy-ui-smoke.mjs` ยังอ้างปุ่มประวัติความคิดใน NoriWorking ที่ถูกซ่อนไว้ใน UI ปัจจุบัน; ทำซ้ำบน baseline v0.47.31 พบผลเหมือนกัน ไม่ใช่ regression ของ LiveAgent. ใช้ชุด UI ปัจจุบันและ relocation acceptance เป็น release gate โดยไม่แก้ไขหรืออ้างผลผ่านของสคริปต์เก่า.
