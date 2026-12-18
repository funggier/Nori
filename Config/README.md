# Nori Config

ไฟล์ต้นแบบ: `Local.example.cmd` — คัดลอกเป็น `Local.cmd`, เลือกเปิด `set "NORI_...=..."` ที่ต้องการ แล้ว Restart Nori ด้วย `Start-Nori.cmd`.

**คู่มือภาษาไทยพร้อมคำสั่งตัวอย่างครบทุก Environment Override**: [docs/CONFIG_TH.md](../docs/CONFIG_TH.md)

- Core ทั้งหมด: Host, Port, **LAN authentication / `NORI_LAN_PASSWORD`**, Data, Ollama External Provider, OpenRouter/OpenCode, Memory Timeout และ Debug
- Plugins: WebAccess (Search, SearXNG legacy URL, Brave API, Chromium Engine, Executable Override, Headless, Download Limits)
- ตัวแปรภายใน `NORI_LAUNCH_*` ถูกกำหนดโดย Launcher เท่านั้น ห้ามแก้เอง
- เก็บ Data, Runtime, Chromium และ Plugins ภายในโฟลเดอร์ Nori. สำหรับ `NORI_DATA_DIR` ใช้ `%~dp0..\Data` เพื่อให้ย้ายโฟลเดอร์ได้; อย่าตั้งพาธตายตัว
- ค่า `NORI_OLLAMA_URL`, `NORI_OPENROUTER_API_KEY`, `NORI_OPENCODE_API_KEY` เป็น **fallback**. หากบันทึกค่าเดียวกันใน Settings ของ Nori, Settings ชนะ. ค่า Env อื่นที่ระบุไว้มีผลตรงตามการทำงานของโค้ด
- ใช้ `NORI_SEARXNG_PORT` เพื่อกำหนดพอร์ตของ SearXNG ในตัว และตั้งแหล่งค้นหาหรือ URL ของเซิร์ฟเวอร์ภายนอกผ่าน **Plugins → SearXNG** WebAccess ใช้การตั้งค่า SearXNG ชุดเดียวกันตามค่าเริ่มต้น; `NORI_SEARXNG_URL` เป็น override เฉพาะ WebAccess

**ความปลอดภัย:** `Config\Local.cmd` มี API Keys ได้ ไม่รวมใน Release, ไม่ควร Commit, ไม่ควรส่งให้ผู้อื่น. Nori เริ่มเป็น Loopback เท่านั้นโดยค่าเริ่มต้น; โหมด LAN ต้องเลือก Private IPv4 เฉพาะเจาะจงและยืนยันด้วยรหัสผ่าน (สร้างอัตโนมัติใน `Data/Runtime/lan-password.txt` เมื่อไม่ตั้งเอง). HTTP Basic ไม่เข้ารหัสข้อมูล/รหัสผ่าน; ใช้เฉพาะ LAN ที่ไว้ใจได้ ห้ามเปิดสู่ Internet.
- `NORI_OLLAMA_LOAD_TIMEOUT_MS` คือเวลาที่ Nori รอเมื่อ Ollama ไม่มีข้อมูลตอบกลับ รวมถึงตอนโหลดโมเดลหรือประมวลผล prompt ก่อนเริ่มสตรีม ค่าเริ่มต้น 0 = ไม่จำกัด หากตั้งเป็นค่าบวกจะจำกัดที่ 30,000–2,147,483,647 ms ตามเวลาที่เครื่องใช้จริง
- `NORI_AUTOMEMORY_TIMEOUT_MS` ค่าเริ่มต้น 0 = ไม่จำกัดเฉพาะงบเวลาของ Automatic Memory; ค่าบวกจำกัด 10,000–180,000 ms. การเริ่ม Chat ใหม่หรือปิด Memory จะยังยกเลิก Worker ได้ตามปกติ
