# Nori Config

ไฟล์ต้นแบบ: `Local.example.cmd` — คัดลอกเป็น `Local.cmd`, เลือกเปิด `set "NORI_...=..."` ที่ต้องการ แล้ว Restart Nori ด้วย `Start-Nori.cmd`.

**คู่มือภาษาไทยพร้อมคำสั่งตัวอย่างครบทุก Environment Override**: [docs/CONFIG_TH.md](../docs/CONFIG_TH.md)

- Core ทั้งหมด: Host, Port, Data, Ollama External Provider, OpenRouter/OpenCode, Memory Timeout และ Debug
- Plugins: WebAccess (Search, SearXNG legacy URL, Brave API, Chromium Engine, Executable Override, Headless, Download Limits)
- ตัวแปรภายใน `NORI_LAUNCH_*` ถูกกำหนดโดย Launcher เท่านั้น ห้ามแก้เอง
- เก็บ Data, Runtime, Chromium และ Plugins ภายในโฟลเดอร์ Nori. สำหรับ `NORI_DATA_DIR` ใช้ `%~dp0..\Data` เพื่อให้ย้ายโฟลเดอร์ได้; อย่าตั้งพาธตายตัว
- ค่า `NORI_OLLAMA_URL`, `NORI_OPENROUTER_API_KEY`, `NORI_OPENCODE_API_KEY` เป็น **fallback**. หากบันทึกค่าเดียวกันใน Settings ของ Nori, Settings ชนะ. ค่า Env อื่นที่ระบุไว้มีผลตรงตามการทำงานของโค้ด
- ค่า SearXNG ที่รวมภายใน Nori ตั้งผ่าน **Plugins → SearXNG**; ตัวแปร `NORI_SEARXNG_URL` คือ fallback ของ WebAccess เดิม

**ความปลอดภัย:** `Config\Local.cmd` มี API Keys ได้ ไม่รวมใน Release, ไม่ควร Commit, ไม่ควรส่งให้ผู้อื่น. Nori ยอมรับ Host เฉพาะ Loopback จนกว่าจะมี Authentication สำหรับ LAN.