# Nori v0.47.24 — Voice Input, LocalONNX, Reasoning Effort

## การใช้งาน
- Voice Input ตั้งค่าจาก Settings ส่วนกลาง และปิดไว้เป็นค่าเริ่มต้น กดไมโครโฟนเริ่มบันทึก กดหยุด หรือหยุดตามช่วงเงียบ 0.5–5 วินาที ข้อความจะถูกนำมาใส่ draft เดิมให้แก้และกด Send เอง โดยไม่มีการเก็บไฟล์เสียง
- Provider LocalONNX ใช้ ONNX Runtime CPU แบบ native แยก worker สำหรับโมเดล Paxa PoopeyASR 50M ตาม adapter เฉพาะโมเดล; ไม่รวม model weights ที่มีเงื่อนไขการเข้าถึง ให้นำเข้าไฟล์จากหน้า Hugging Face ที่ได้รับสิทธิ์เอง
- Provider Ollama ใช้ endpoint ที่ตั้งไว้เดิมและแสดงความสามารถ audio ตามข้อมูลจริง
- HTTPS แบบเลือกเปิดบนพอร์ตเดิมสำหรับ LAN; ต้องเชื่อถือ CA ด้วยตนเอง ไม่แก้ trust store อัตโนมัติ และไม่ปิดการตรวจสอบ TLS
- Reasoning Effort สำหรับ Chat, Session Settings, Group Settings, Role Configuration Default และ Supervisor/Worker: เลือกได้ตามความสามารถของโมเดล และแสดงช่องสีจางเมื่อไม่รองรับ ไม่เปลี่ยนค่าของบทบาทอื่นเมื่อสลับรูปแบบ 1/2/3 โมเดล
- Voice Input เป็นโมดูลถอดเสียง ไม่ใช่ Realtime Voice และไม่เปลี่ยนการจัดคิว Chat/SessionGroup เดิม

ขั้นตอนเพิ่มเติม: [Config manual](CONFIG_TH.md) และ [Voice Input Core](../src/core/voice-input/README.md)

## ขอบเขตการทดสอบ
ทดสอบ Native ONNX CPU ด้วยกราฟสังเคราะห์, Ollama ด้วยเสียงสังเคราะห์ และ Chromium ด้วยไมโครโฟนจำลอง ไม่มีการใช้เสียงส่วนตัว ทดสอบ TLS ด้วย CA แยกเฉพาะ fixture (ไม่ติดตั้ง CA ลงเครื่องจริง); โมเดล Paxa ตัวจริงยังรอการนำเข้า weights ที่ได้รับสิทธิ์
