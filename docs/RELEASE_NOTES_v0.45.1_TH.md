# Nori v0.45.1 — ChatGPT-MCP External Intelligence Mode

วันที่: 21 ธันวาคม 2026

## ภาพรวม

ปรับ ChatGPT-MCP จากเพียงช่องทางเชื่อมต่อ MCP ให้เป็น External Intelligence Mode ที่ควบคุมการทำงานผ่าน Nori Core ได้โดยตรง โดยไม่เปิดให้ส่งข้อความเข้า Nori internal model/agent ใน SessionGroup เดียวกัน พร้อมแยก Listener ของ MCP เป็น loopback-only endpoint และปรับการคืนค่า Composer เมื่อเปลี่ยนกลับไปใช้ Model Provider ปกติ

## สิ่งที่เปลี่ยนแปลง

- **External Intelligence Provider:** เพิ่ม `ChatGPT-MCP` ใน Provider selector ของ Composer โดยเป็น control channel ไม่ใช่ Model Provider และไม่ต้องเลือก Model
- **Composer safety:** เมื่อเลือก ChatGPT-MCP จะปิด Model, Think, Reasoning Effort, Chat input, Send, Attach Files และ Refresh Models; Tools แสดงเป็นเปิดและถูกล็อกไว้เพื่อสื่อว่า MCP tools พร้อมใช้งานตาม Permission/Governance ของ Nori Core
- **Provider restoration:** เมื่อเปลี่ยนกลับไป Provider ปกติ Composer จะคืน Model/Think/Reasoning Effort/Tools preferences ที่บันทึกไว้ และเปิด controls ตามความสามารถของ Provider นั้น
- **Backend enforcement:** Internal chat API ตอบ HTTP 409 เมื่อ SessionGroup เลือก ChatGPT-MCP โดยไม่ persist ข้อความหรือเริ่ม Nori model/agent turn
- **SessionGroup policy:** บันทึก External Intelligence provider เป็น workspace policy และตรวจ provider selection ซ้ำก่อนอนุญาตให้ MCP tools เข้าถึง SessionGroup
- **MCP isolation:** แยก MCP listener เป็น HTTP loopback-only endpoint บน 127.0.0.1; Tunnel ตรวจ process identity ของ Nori และ loopback listener ก่อนเชื่อมต่อ
- **Documentation:** เพิ่มคำอธิบาย Provider selection, External Intelligence Mode และพฤติกรรมการปิด/คืนค่า Composer ในคู่มือภาษาไทย

## การตรวจสอบ

- Full regression suite: **495 tests, 493 passed, 0 failed, 2 skipped**; `npm test` exit code 0
- ChatGPT-MCP provider/backend regression: ตรวจ provider gating, SessionGroup access และการปฏิเสธ internal chat
- Live Portable v0.45.0: ยืนยัน UI controls ใน External mode, HTTP 409 จาก internal chat API และไม่มีข้อความถูกบันทึก
- MCP Tunnel: healthz/readyz/control-plane ผ่านหลัง restart; runtime info, tool discovery, prepare และ execute ผ่าน
- Source ↔ Portable parity: `web/app.js`, `src/server.js` และ `docs/CHATGPT_MCP_PROVIDER_TH.md` ตรงกันด้วย SHA-256
- JavaScript syntax checks และ `git diff --check`: ผ่าน

## ข้อจำกัด / ขอบเขตการยืนยัน

- การสลับ Provider กลับผ่าน UI จริงและการตรวจค่าที่คืนมาทุกช่องยังไม่ได้ยืนยันในรอบนี้ เพราะ Browser ที่เปิดอยู่เป็นหน้า YouTube ใน Firefox และไม่มี Chrome window ที่สามารถใช้ทดสอบ Nori UI ได้โดยไม่รบกวนงานที่เปิดอยู่
- การคืนค่า Composer มี implementation และผ่าน regression suite แต่ควรทำ UI acceptance test เพิ่มใน Browser session ที่เปิด Nori โดยตรง
- การทดสอบ Portable runtime ที่อ้างถึงข้างต้นเป็นการตรวจ v0.45.0 ที่ deploy อยู่ก่อนหน้า; ZIP ของ v0.45.1 ต้องผ่าน build/packaged acceptance ก่อนเผยแพร่

## การใช้งาน

เปิด ChatGPT-MCP ใน Settings และเชื่อม Secure MCP Tunnel ตามคู่มือ [CHATGPT_MCP_TUNNEL_TH.md](CHATGPT_MCP_TUNNEL_TH.md) จากนั้นเลือก `ChatGPT-MCP` ใน Provider selector ของ SessionGroup ที่ต้องการให้ ChatGPT เป็น External Intelligence

เมื่อต้องการกลับไปใช้ Nori internal model ให้เปลี่ยน Provider เป็น backend ปกติ Composer จะกลับมาเปิดใช้งานตาม Provider ที่เลือก