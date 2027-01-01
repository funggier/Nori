# Nori v0.47.30 – Live Voice

Nori เพิ่มการสนทนาเสียงสดแบบต่อเนื่องบน Core เดิม โดยไม่สร้าง Session หรือความเข้าใจแยกสำหรับเสียง และยังใช้ Chat แบบข้อความกับ Voice Input เดิมได้ตามปกติ

## การใช้งาน
- เลือก Normal / Live Voice ก่อน Provider ที่ช่องแชท เมื่อเป็น Main แบบ Role Configuration สองหรือสามโมเดลเท่านั้น เลือกโมเดลที่สนทนาจากหน้า Chat ตามเดิม
- กดไมค์ครั้งเดียวและคุยต่อเนื่องจนกดหยุด ข้อความระหว่างพูดเป็น partial; เมื่อจบช่วงพูด Final เท่านั้นเข้าสู่แชทเดิม การพิมพ์และไฟล์แนบที่รอส่งไม่ถูกล้าง
- การพูดแทรกยกเลิกการอ่านเสียงเท่านั้น ไม่ยกเลิกงาน Supervisor/Worker; สถานะและรายงานของ Core ยังคงเป็นข้อมูลจริง
- ตั้งค่า Live Voice แยก STT Provider/Model/Language, Silence delay, Keep loaded ของ STT/TTS, voice, speed, gain, pitch, bass/treble, formant และ seed; สามารถปิดได้อิสระจาก Voice Input/Read Aloud
- เฟรม PCM มี sequence/ACK และคิวจำกัด ไม่บันทึกเสียงดิบ; LAN ต้องใช้ HTTPS ที่เชื่อถือได้; ไม่เปิดไมค์อัตโนมัติหลัง reload

## โมเดลและการทดสอบ
- VISAI OpenSpeech Streaming INT8 (CTC Flash c5) แบบ encoder cache จริง รองรับไทย อังกฤษ จีน; โมเดลแยกติดตั้งจาก [ModelLists](https://github.com/funggier/ModelLists) ไม่รวมอยู่ในโปรแกรม
- ทดสอบ native ONNX CPU จริงและ Chromium พร้อม MakHam Paradee TTS จริงในเครื่องบนข้อความภาษาไทยสังเคราะห์สำหรับ QA ความยาว 4.675 วินาที: partial แรก “สวัสดีครับ” หลังรับเสียงถึง 1.28 วินาที, ประมวลผลรวมราว 0.27 วินาทีไม่รวมเวลาโหลด/ส่งเสียง, final มีชื่อ Nori คลาดเคลื่อนเล็กน้อย นี่เป็นการทดสอบประโยคเดียว ไม่ใช่ผลวัดความแม่นยำทั่วไป
- แก้การสูญเสียคำช่วงเปิดไมค์โดยเปิดโมเดลและช่องรับเสียงให้พร้อมก่อนเริ่มจับไมค์ ทดสอบทั้ง partial/final จริงและเสียง TTS 24 kHz ที่เบราว์เซอร์
- Paxa Streaming adapter และ package schema แยกมี source/fixture tests แล้ว; การยืนยัน native graph คู่จริงของ Paxa ยังรอไฟล์ที่ได้รับอนุญาต ดังนั้นยังไม่อ้างว่าทดสอบ Paxa Streaming จริงแล้ว Paxa แบบ whole clip เดิมยังรองรับ Voice Input
- MakHam TTS เป็นแพ็กเกจส่วนตัวที่เตรียมไว้ทดสอบ การเผยแพร่สิทธิ์ของแพ็กเกจส่วนประกอบอื่นเป็นคนละเรื่องกับ Nori และไม่ได้แนบโมเดลใดมาใน ZIP

## อัปเกรด
ปิดเวอร์ชันเดิมด้วย Stop-Nori.cmd ก่อน คัดลอก Data ทั้งโฟลเดอร์ไปยังเวอร์ชันใหม่ เก็บสำรองเวอร์ชันเก่าไว้จนกว่าตรวจการตั้งค่าและแชทครบ
ดู [คู่มือ Live Voice ภาษาไทย](LIVE_VOICE_TH.md) และ [ModelLists](https://github.com/funggier/ModelLists).
