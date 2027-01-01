# Model Package Manager — Local Runtime Models

Nori ไม่รวม model weights ในตัวโปรแกรม ให้ติดตั้งแพ็กเกจแยกจาก [ModelLists](https://github.com/funggier/ModelLists) หรือแพ็กเกจที่ผู้ใช้จัดทำเอง หากตรง format และ adapter ของ Core

## การใช้งาน
1. เปิด Settings > Local Runtime Models แล้วเลือก LocalPython Models หรือ LocalONNX Models
2. LocalPython ครั้งแรก: ติ๊กยอมรับเงื่อนไข Microsoft Runtime (เริ่มต้นไม่ติ๊ก) ระบบตรวจ SHA-256 และเตรียม Python 3.11/uv ที่มากับ Nori โดยอัตโนมัติ ไม่ต้องติดตั้ง Python ระบบ ไม่ต้องเลือกพาธ Runtime หรือกด Prepare เพิ่ม
3. กดเลือกไฟล์แพ็กเกจหลายไฟล์ (.lpmodel หรือ .onnxmodel ตามประเภท) ได้สูงสุด 32 ไฟล์ต่อชุด
4. สำหรับ LocalPython ให้ติ๊กยืนยันความไว้วางใจ Worker ภายนอกครั้งเดียวต่อชุด แล้วกด Install selected files; Worker ทำงานด้วยสิทธิ์ OS ของ Nori ไม่ใช่ sandbox เลือกไฟล์ที่เชื่อถือได้
5. ระบบตรวจ hash และความเข้ากันได้ก่อนติดตั้งทีละไฟล์ แสดงชื่อและผลของแต่ละไฟล์ ถ้าไฟล์หนึ่งผิดพลาด ไฟล์อื่นจะติดตั้งต่อได้ ไม่ตัดสิทธิ์การติดตั้งตาม license หรือ usage metadata
6. รายการติดตั้งแสดง STT/TTS, ID/เวอร์ชัน, ภาษา, สถานะ และ license ตามที่แพ็กเกจประกาศ ใช้ Remove เพื่อถอดโมเดลออกจาก library
7. Voice Input และ Read Aloud เลือกโมเดลที่เหมาะกับงานและพร้อมใช้งานจริงจาก library

## LocalPython (.lpmodel)
รองรับ Universal V4 STT/TTS payload ของ VoxWeaveSTT/VoxWeaveTTS และใช้ Runtime ร่วมกัน การติดตั้งและ inference แบบ offline ใช้ wheels ที่บรรจุในแพ็กเกจ ตรวจ SHA-256, ownership marker, และ trust digest โดย Core ไม่ดาวน์โหลดโมเดลหรือ dependency อัตโนมัติ นอกจาก metadata ข้อมูลสิทธิ์เป็นข้อมูลประกอบ ไม่ต้องยืนยันแยกรายโมเดล

Runtime ที่ผ่านการยืนยัน, consent marker และโมเดลอยู่ใต้ Data/ModelPackages/LocalPython; เมื่อหยุด Nori แล้วย้ายทั้งโฟลเดอร์ Nori ข้อมูลจะย้ายไปด้วย ไม่ต้องยอมรับซ้ำ การอัปเกรดโดยย้าย Data เพียงโฟลเดอร์เดียวแยกจากการย้ายโปรแกรมทั้งชุด ควรสำรอง Data เดิมก่อน

## LocalONNX (.onnxmodel)
รูปแบบ ZIP data-only เริ่มด้วย manifest.json ของ nori.model-package v1, package {id,version,kind,title,languages}, runtime {provider,adapter,model}, rights และ files map {sha256,size}. Core รองรับ adapter เฉพาะที่ติดตั้งจริง ไม่ใช่ generic ONNX inference ทุก graph และไม่รัน Python Worker จาก .onnxmodel. ตรวจ schema/hash, จำกัดขนาดและ path traversal, duplicate entries, exact files และเก็บ owner marker ที่ Data/ModelPackages/LocalONNX/<id>@<version>. Raw Paxa file เดิมที่ Data/Models/LocalONNX ยังใช้ได้เมื่อพร้อม และมีเฉพาะตัวที่พร้อมใช้ในช่องเลือก Voice Input.

แพ็กเกจ Paxa PoopeyASR 50M INT8 v1.0.0 พร้อมดาวน์โหลดที่ [Model-STT-ONNX-PaxaPoopeyASR](https://github.com/funggier/Model-STT-ONNX-PaxaPoopeyASR/releases/tag/v1.0.0); รุ่น v0.47.28 ทดสอบ inference ภาษาไทยและอังกฤษจริงบน CPU แล้ว ไม่ต้องยอมรับเงื่อนไข Python เพื่อใช้ ONNX. SHA-256 ที่เผยแพร่: f5d5ab63f2235eff24c15140737b82407e48b509e3c0be1499b8669796f5fba8.

### Native ONNX Dictation (v0.47.31)
รองรับ adapter แบบ data-only เพิ่มอีก 3 แบบ: VISAI OpenSpeech Flash (CTC), Pathumma FastConformer (RNN-T) และ Typhoon ASR (offline transducer export) สำหรับ Voice Input ที่ถอดเสียงหลังจบประโยค ไม่ใช่ Live Voice streaming แม้ชื่อโมเดลต้นทางจะมีคำว่า Realtime. ระบบโหลดกราฟและ tokenizer ที่ตรง schema, ใช้ CPU, ตรวจ SHA-256 ตาม manifest, รองรับ keep-loaded/unload และถอนการติดตั้งตามปกติ. ดาวน์โหลดรุ่นที่เผยแพร่ได้จาก ModelLists; รายการ source builder ไม่มีแพ็กเกจติดตั้งสำเร็จรูปและต้องใช้ไฟล์ต้นทางที่ได้มาอย่างถูกต้อง.

## หมายเหตุ
- ModelLists แยกสถานะแพ็กเกจพร้อมเผยแพร่กับที่ยังต้องตรวจสิทธิ์หรือ adapter ไม่ใช่ทุกโมเดลใน catalog จะติดตั้งได้
- การนำไปเผยแพร่/ใช้เชิงพาณิชย์ยังขึ้นกับเงื่อนไข upstream model, dependency และ license ของแพ็กเกจนั้น ๆ
- Web UI บน LAN ต้องใช้ HTTPS; UI ส่งไฟล์แบบ streaming และไม่เก็บ audio/transcript ชั่วคราวไว้เป็นไฟล์ผู้ใช้
- Stop-Nori ต้องปิด Worker และคืน drive alias ของ installation; อย่าเปลี่ยน Data หรือ Runtime ขณะ Nori ทำงาน
