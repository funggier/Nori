# LiveTalk (สนทนาเสียงสด) — เดิมชื่อ Live Voice

LiveTalk แยกจาก Voice Input หรือการพิมพ์ตามคำพูด ระบบนี้ใช้แชทและ NoriCortex เดิม โดย Role Configuration ต้องเป็นแบบสองหรือสามโมเดล และ Main ต้องใช้ Native Provider ไม่ใช่ ChatGPT-MCP

## ตั้งค่า
1. เข้า Settings > Local Runtime Models ติดตั้งโมเดล STT ที่รองรับ Streaming จริง และโมเดล TTS ที่ต้องการ ตามเงื่อนไขของแต่ละแพ็กเกจ
2. เข้า Settings > LiveTalk เปิด Enable LiveTalk เลือก STT Provider/Model/Language และเสียง TTS ปรับ Silence delay 0.5–2 วินาที ไม่จำเป็นต้องเปิด Voice Input หรือ Read Aloud พร้อมกัน
3. Keep recognition model loaded และ TTS Keep model loaded เป็นตัวเลือกอิสระ; LocalPython TTS ใช้ runtime ร่วมกับ Read Aloud จึงสลับโมเดลเมื่อจำเป็น ไม่อ้างว่าทุกโมเดลอยู่ใน RAM พร้อมกัน
4. เลือก LiveTalk ที่หน้า Chat ก่อน Provider แล้วเลือก provider/model/effort ที่ใช้คุยตามปกติ กดปุ่มไมค์ครั้งเดียวเพื่อเริ่ม และกดอีกครั้งเพื่อหยุด

หาก Enable LiveTalk กดไม่ได้ ระบบจะแสดงสาเหตุใต้ตัวเลือกนั้นทันที: ยังไม่มี Streaming STT ที่พร้อมใช้, ไม่มี TTS model หรือยังไม่มีเสียง (voice) ของโมเดลที่เลือก โมเดล STT แบบถอดข้อความหลังจบประโยค (whole-utterance dictation) ไม่แสดงเป็นทางเลือกสำหรับ LiveTalk ให้ติดตั้งแพ็กเกจ Streaming เช่น VISAI OpenSpeech Streaming INT8 จาก [ModelLists](https://github.com/funggier/ModelLists) แล้วเปิดหน้าตั้งค่าใหม่

## พฤติกรรม
ข้อความระหว่างถอดเสียงเป็น partial ที่ยังไม่ส่งให้โมเดล เมื่อจบช่วงพูด (VAD และเวลาหยุดที่ตั้งไว้) Final เท่านั้นเข้าสู่แชทเดิมด้วย request/input ID ที่ใช้ใน Core ตามปกติ การพิมพ์และไฟล์แนบเดิมไม่ถูกล้างเมื่อพูด หากเปลี่ยนหน้าแชทก่อนรับคำสั่ง final ระบบเก็บข้อความที่ยังไม่ส่งไว้ใน draft ของแชทต้นทาง ไม่ย้ายไปอีก Group

การพูดแทรกระหว่างตอบ (barge-in) ยกเลิกเฉพาะการอ่านออกเสียงของ LiveTalk ไม่ได้หยุดงานของ Supervisor หรือ Subagent ไมค์ใช้ Echo Cancellation และ Noise Suppression ของเบราว์เซอร์; ผลจริงอาจขึ้นกับไมค์ ลำโพง และสภาพห้อง เมื่อปิดแท็บ/สลับ Group หรือ mode จะหยุดการส่งเสียง ไม่เปิดใหม่อัตโนมัติ และไม่ยกเลิกงานที่ Core รับไปแล้ว

## ความเป็นส่วนตัวและ Portable
เฟรม PCM16 mono 16 kHz ใช้คิวขนาดจำกัด มี sequence และ idempotent acknowledgement ไม่บันทึกไฟล์อัดเสียง การถอดเสียงเป็นแบบ local บน Nori Server และ LAN ต้องใช้ HTTPS ที่เชื่อถือได้ ผู้ใช้เลือกกดพูดเองเสมอ ข้อความ final จะถูกเก็บเหมือนข้อความ Chat ปกติ

## Model capability
Paxa PoopeyASR 50M streaming ใช้ `stream.int8.onnx` และ `read.int8.onnx` แบบเก็บ state/cache และ `model.int8.onnx` สำหรับ dictation ในแพ็กเกจเดียว รุ่น 1.0.0 แบบ whole clip เดิมจะไม่แสดงใน LiveTalk ว่ารองรับ Streaming
- Model source: https://huggingface.co/paxalabs/paxa-poopeyasr-50m (CC BY-SA 4.0)
- Inference algorithm: https://github.com/paxalabs/paxa-poopeyasr (Apache-2.0), upstream reference commit 26d86bd5278c104311cfb3eba140cbf1915dd7aa
- ModelLists: https://github.com/funggier/ModelLists

VISAI OpenSpeech Streaming Flash INT8 ใช้ encoder chunk c5 (400 ms, look-ahead 320 ms) และ frontend กับ tokenizer ที่ตรวจสอบจาก PyThaiNLP โดยส่ง state/cache ของ encoder แบบต่อเนื่อง รองรับไทย อังกฤษ จีน โมเดลนี้เป็น Streaming-only สำหรับ LiveTalk ไม่แสดงเป็นโมเดล Dictation
- Original: https://huggingface.co/VISAI-AI/visai-openspeech-streaming-flash-preview
- Pinned INT8 conversion: https://huggingface.co/pythainlp/pythaiasr-visai-openspeech-streaming-flash-preview-onnx/tree/b35abbf0f09cd01d791ca58be16138ba3caad6d6
- Inference reference: https://github.com/PyThaiNLP/pythaiasr (Apache-2.0), commit 8baf780fa2a9a12ef12b153ee5d0da9838b27a80
