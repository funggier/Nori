# ChatGPT-MCP External Intelligence Bridge

สถานะ: Experimental · Nori v0.45.0

## แนวคิด

ChatGPT ทำหน้าที่เป็น External Intelligence ที่เชื่อมต่อ Nori Core ผ่าน MCP Streamable HTTP โดยตรง ไม่ใช่ ChatGPT Model Provider และไม่ใช่ Plugin ที่จำลอง Nori เป็น Agent อีกตัวหนึ่ง

Nori Core ยังคงเป็นเจ้าของ Execution Environment ทั้งหมด ได้แก่ SessionGroup, Session, OngoingUnderstanding, Context, Knowledge, Permission, Tool Broker, Effect Journal และ Activity Audit การเรียกใช้ Tool จาก ChatGPT จึงผ่านกติกาและสถานะจริงของ Nori Core

## เปิดใช้งาน

ในเครื่องที่รัน Nori ให้เปิดค่าใน `Config/Local.cmd`:

```cmd
set "NORI_CHATGPT_MCP_ENABLED=1"
```

จากนั้น Restart Nori

Endpoint ภายในเครื่อง:

```text
http://127.0.0.1:<NORI_PORT>/mcp/chatgpt
```

Endpoint จะปิดเมื่อไม่ได้ตั้ง `NORI_CHATGPT_MCP_ENABLED=1` และต้องเปิด Understanding Core lifecycle ด้วย

## เชื่อมต่อ ChatGPT Web

Nori Portable รวม OpenAI Secure MCP Tunnel client สำหรับเชื่อม ChatGPT Web เข้ากับ endpoint แบบ loopback ของ Nori

1. เปิด Nori บนเครื่องที่ต้องการให้เป็น Execution Environment
2. ไปที่ **Settings → ChatGPT-MCP Tunnel**
3. กรอก Tunnel ID, Runtime API Key และ Organization ID แล้วกดบันทึก
4. กด Start MCP และรอให้ Tunnel health/readiness ผ่าน
5. ตั้งค่า ChatGPT connector ให้เชื่อมต่อ Nori tunnel ตามการตั้งค่าของ ChatGPT

สามารถแก้ไข credential, ล้างค่า, ตั้งใหม่ และ Start/Stop Tunnel ได้จากหน้าต่าง Settings เดียว ดู [คู่มือ Secure MCP Tunnel](CHATGPT_MCP_TUNNEL_TH.md)

## MCP capabilities

Transport: MCP Streamable HTTP ผ่าน HTTP POST และ JSON-RPC 2.0

รองรับ Initialize, Ping, Tools List และ Tools Call โดย endpoint ทำงานแบบ stateless และไม่ต้องใช้ MCP-Session-Id ส่วน GET/SSE server-initiated stream ยังไม่รองรับ

เครื่องมือที่เปิดให้ ChatGPT ใช้ประกอบด้วย:

- Runtime information
- รายการ SessionGroups และ Sessions
- อ่าน OngoingUnderstanding และ Session context
- อ่าน Work Checkpoints
- ค้นหา Tool catalog และ schema
- Prepare Tool เพื่อสร้าง single-use ticket
- Execute Tool ผ่าน ticket ที่ผูกกับ SessionGroup, Session, Plugin และ permission revision
- บันทึก Understanding และ Progress ผ่าน Nori Core

ชื่อ Tool และ argument schema ที่แท้จริงได้จาก `tools/list` ของ endpoint ใน runtime แต่ละครั้ง

## Permission และความปลอดภัยของการทำงาน

- การค้นหา Tool ไม่ได้ให้สิทธิ์ execute โดยอัตโนมัติ
- Prepare/Execute ใช้ Nori Core Tool Broker และ permission ของ SessionGroup
- Tool ที่ต้องยืนยันจะต้องได้รับ explicit confirmation ก่อน execute
- Ticket ใช้ครั้งเดียว ผูกกับ Session และ permission revision; หาก permission เปลี่ยนต้อง Prepare ใหม่
- Mutation ใช้ Effect Journal ก่อน dispatch และไม่ replay ผลลัพธ์ที่ไม่แน่นอน
- ChatGPT activity ถูกบันทึกใน Session Activity พร้อม source attribution `chatgpt-mcp`
- Private model thinking ของ Nori ไม่ถูกส่งออกผ่าน Context API
- การจัดการ Tunnel credentials ผ่านหน้าเว็บจำกัดเฉพาะ local client บนเครื่อง Nori

## ข้อจำกัด

- ChatGPT-MCP เป็น External Intelligence interface ไม่ได้เพิ่ม ChatGPT เป็น Nori Model Provider
- Secure Tunnel ต้องใช้ Runtime API Key, Tunnel ID และ Organization ID ที่ถูกต้อง
- ต้องเปิด MCP endpoint ใน Config และ Restart Nori ก่อน Start Tunnel
- Tunnel lifecycle เป็น manual; Nori ไม่เริ่มหรือหยุด Tunnel อัตโนมัติเมื่อ Core start/stop
- Runtime API key ถูกเก็บด้วย Windows DPAPI CurrentUser; การย้ายไป Windows account หรือเครื่องอื่นต้องตั้งค่าใหม่
- MCP Resources, Prompts และ GET/SSE server-initiated stream ยังไม่อยู่ในขอบเขต implementation ปัจจุบัน

## ทางเลือก: เชื่อม Nori ผ่าน LConnect/BConnect

หากต้องการให้ ChatGPT เรียก HTTP request tools ผ่าน LConnect หรือ BConnect แทนการเชื่อม MCP โดยตรง ดู [คู่มือ ChatGPT Direct Nori Tools](CHATGPT_DIRECT_NORI_TOOLS_TH.md) ทั้งสองแนวทางสามารถใช้ Nori Core เป็น execution authority ได้ แต่มี connector และ transport คนละแบบ
