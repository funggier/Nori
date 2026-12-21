# Nori Config

ไฟล์ตัวอย่าง: `Local.example.cmd` คัดลอกเป็น `Local.cmd` แล้วเปิดใช้เฉพาะบรรทัด `set "NORI_...=..."` ที่ต้องการ จากนั้น Restart Nori ด้วย `Start-Nori.cmd`

คู่มือ Environment Overrides: [docs/CONFIG_TH.md](../docs/CONFIG_TH.md)

## กลุ่มการตั้งค่า

- **Core:** Host, Port, Data directory, LAN authentication, Ollama และ Runtime options
- **Model Providers:** Ollama, OpenRouter และ OpenCode
- **External Intelligence:** `NORI_CHATGPT_MCP_ENABLED` เปิด/ปิด ChatGPT-MCP endpoint แยกจาก Model Providers และ Plugin Registry ดู [คู่มือ ChatGPT-MCP](../docs/CHATGPT_MCP_PROVIDER_TH.md) และ [คู่มือ Secure MCP Tunnel](../docs/CHATGPT_MCP_TUNNEL_TH.md)
- **Plugins:** WebAccess, SearXNG, Chromium และ Download limits

## ChatGPT-MCP Tunnel

เปิด `NORI_CHATGPT_MCP_ENABLED=1` ใน `Local.cmd` แล้ว Restart Nori จากนั้นจัดการ Tunnel ID, Runtime API Key, Organization ID และ Start/Stop ได้จากหน้าเว็บ **Settings → ChatGPT-MCP Tunnel** ไม่ต้องกรอก credential ในไฟล์ Config

## ข้อควรระวัง

- `Config/Local.cmd` อาจมี API keys และ secrets ห้าม Commit หรือรวมใน Release ZIP
- ค่า `NORI_OLLAMA_URL`, `NORI_OPENROUTER_API_KEY` และ `NORI_OPENCODE_API_KEY` เป็น fallback; ค่าที่บันทึกใน Settings ของ Nori มี precedence สูงกว่า
- Nori ใช้ Loopback เป็นค่าเริ่มต้น หากเปิด LAN ให้เลือก Private IPv4 ที่ไว้ใจได้และตั้งรหัสผ่านที่แข็งแรง
- HTTP Basic ไม่เข้ารหัสข้อมูลหรือรหัสผ่าน ห้ามเปิด Nori API สู่ Public Internet
- ข้อมูล Tunnel credential อยู่ใน `Data/Runtime/ChatGPT-MCP-Tunnel` เข้ารหัสด้วย Windows DPAPI CurrentUser และไม่รวมใน Portable Release
