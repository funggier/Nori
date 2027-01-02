# Nori v0.47.33 — Typhoon Runtime, LiveTalk modes และการจัดระเบียบ Workspace

วันที่ 2 มกราคม 2027

## การเปลี่ยนแปลง
- แยก Chat Mode เป็น Normal, LiveTalk STS, LiveTalk STT + TTS, LiveAgent และ ChatGPT-MCP โดย ChatGPT-MCP เป็นโหมดควบคุมจากภายนอก ไม่ใช่ Provider ของโมเดลทั่วไป
- LiveTalk STS ใช้โมเดลเสียงตัวเดียวในบทบาท Conversation และส่งข้อความทั้งสองฝั่งเข้าสู่ Supervisor ตาม Role Configuration เดิม; STT + TTS ใช้การตั้งค่า TTS ร่วมกับ ReadAloud; LiveAgent ใช้ความสามารถจริงของโมเดล native ที่เลือก โดยไม่อ้างความสามารถเรียกเครื่องมือเมื่อ runtime ไม่รองรับ
- รองรับ Typhoon2AudioRuntime แยกโปรแกรมผ่าน HTTP API: ตรวจสถานะและทรัพยากร, เลือกโมเดล, สั่งโหลด/ถอนจาก RAM, รับส่งเสียงและข้อความ, และยกเลิก turn. ไม่ติดตั้งหรือถอนแพ็กเกจโมเดลผ่าน Nori. เก็บ API key ใน Data และไม่เปิดเผยแก่ browser. Runtime ไม่รวมอยู่ใน ZIP ของ Nori และ Nori ไม่ปิดเซิร์ฟเวอร์ที่ผู้ใช้เปิดแยกเอง
- Settings จัดกลุ่ม Main Core, Normal Mode, LiveTalk Mode, MCP Control Mode. LiveTalk STS + LiveAgent, LiveTalk STT และ LiveTalk TTS + ReadAloud ตั้งค่า residency แยกกัน และ TTS ใช้การตั้งค่าเดียวจริง. เมื่อบันทึก Settings จะอยู่หน้าเดิมพร้อมสถานะสำเร็จ/ผิดพลาด
- ลดเมนูซ้ำใน SessionGroup; GroupFile และ GroupStatus อยู่ใน NoriCortex Inspector ร่วมกับ NoriComputer และ NoriCortex; เปลี่ยนชื่อ Files เป็น GroupFile
- NoteScript มี Play และ ProjectFile: เล่นไฟล์ .md เดิม, แสดงรายการต้นฉบับใน Data/NoteScript/projects แบบอ่านอย่างเดียว, ลบเฉพาะไฟล์ที่ผู้ใช้ยืนยัน. เมื่อสร้างเพลงต้นฉบับโดยไม่ได้ระบุที่เก็บไฟล์โน้ต ให้เก็บ .md ใน ProjectFile แม้จะ render WAV ด้วย

- แก้ปัญหา Windows npm 11.16.0 ค้างเมื่อ TEMP ของ Execution Workspace ยาว 227 ตัวอักษรในโฟลเดอร์ที่ย้ายลึก: รักษา Session Temp เดิมเมื่อสั้นพอ แต่ Job ที่ path ยาวใช้โฟลเดอร์ชั่วคราวแบบสั้นเฉพาะ Job ภายใต้ Data/Runtime/ExecTemp ซึ่งลบเมื่อ Job จบหรือหยุด; HOME/cache/config/prefix และข้อมูล Session เดิมไม่เปลี่ยน ถ้า Data ยังอยู่ลึกเกินข้อจำกัดจะแจ้งให้ย้ายไป path สั้นกว่าแทนการค้าง.

## การตั้งค่า Typhoon
เปิด Typhoon2AudioRuntime แยกต่างหาก จากนั้นไปที่ Settings > LiveTalk Mode > LiveTalk STS + LiveAgent เลือก Typhoon ตั้ง API endpoint (เช่น http://127.0.0.1:11445) และ API key จาก Config/ApiToken.txt ของ runtime จากนั้น refresh model catalog และเลือกโมเดลที่ติดตั้งจริง เปิดโหมดเสียงตามต้องการ เลือก LiveTalk STS สำหรับ Role Configuration แบบแยก หรือ LiveAgent สำหรับ Unified. Typhoon v0.1.0 เป็น runtime CPU รุ่นทดลอง ตอบเสียงแบบประมวลผลจบก่อนส่งกลับ ไม่รับประกัน realtime latency หรือ native tool calling. โมเดลและ runtime แยกมีเงื่อนไขสิทธิ์ของ upstream; ไม่แนบ weights หรือแพ็กเกจส่วนตัวใน Release.

## การย้ายเวอร์ชัน
หยุด Nori เดิมก่อนสำรอง Data และคัดลอก Data เข้า portable folder รุ่นใหม่ ตรวจดู Group และ Settings ก่อนลบของเดิม. รุ่นเก่าและ Data ที่กำลังใช้งานไม่ถูกแก้ไขระหว่างการพัฒนา.

## ผลทดลองจริงบน Windows CPU
- Source tests: 923 รายการ, ผ่าน 918, ข้าม 5, ไม่พบข้อผิดพลาด; Browser UI 18 ชุดผ่าน รวม Native STS/LiveAgent fixture, STT/TTS, Voice Input, model packages, การตั้งค่า Role, NoteScript ProjectFile, NoriCortex และ navigation เดิม. LocalPython Whisper Tiny v1.0.3 ผ่านการติดตั้งใน Data ทดสอบ ถอดเสียง offline ภาษาอังกฤษจริง และถอนการติดตั้ง.
- Typhoon 2 Audio 8B Q4 CPU: Nori ตรวจพบโมเดลและสั่งโหลดได้จริง, LiveTalk STS รับ WAV ภาษาไทยคำถาม 2 + 3, transcript “2 บวก 3 เท่ากับเท่าไหร่ครับ”, ตอบ “2 + 3 เท่ากับ 5 ครับ” พร้อม PCM 2.12 วินาที และส่งข้อความให้ Supervisor ทดสอบหนึ่งครั้ง; เวลารวม 147.36 วินาที. LiveAgent แบบ Unified รับคำถามเดียวกันและตอบด้วยเสียง “สองบวกสามเท่ากับห้าครับ” PCM 1.76 วินาที, เวลารวม 143.42 วินาที; ไม่มี Supervisor เพิ่มหรือการอ้างว่าเรียกเครื่องมือได้. ทั้งสองโหมดใช้โมเดลเดียวใน runtime จริง, transcript เป็น pass แยกของโมเดลเดิม. หลังทดสอบ Nori สั่ง unload และ Stop-Typhoon ปิดบริการทั้งสอง port สำเร็จ. ผลนี้เป็นการทดสอบความเข้ากันได้ ไม่ใช่ benchmark การพูดสดแบบ realtime.
