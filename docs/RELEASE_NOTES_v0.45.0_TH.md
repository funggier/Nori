# Nori v0.45.0 — ChatGPT-MCP Secure Tunnel และ Settings UI

วันที่: 21 ธันวาคม 2026

## ภาพรวม

เพิ่ม ChatGPT-MCP ให้เป็นช่องทาง External Intelligence ที่เชื่อม ChatGPT Web เข้ากับ Nori Core โดยตรงผ่าน MCP Streamable HTTP และ OpenAI Secure MCP Tunnel การทำงานของ Tools ยังคงผ่าน Nori Core, Permission, Tool Broker, Effect Journal และ Activity Audit ไม่เรียก Nori Model เพื่อทำหน้าที่เป็น proxy

## สิ่งที่เพิ่มและปรับปรุง

- **ChatGPT-MCP endpoint:** เพิ่ม `/mcp/chatgpt` แยกจาก Model Provider และ Plugin Registry
- **Nori Core tools:** เปิดให้ ChatGPT อ่าน Runtime, SessionGroups, Sessions, OngoingUnderstanding, Context และ Work Checkpoints พร้อม Tool discovery และ Prepare/Execute แบบมี single-use ticket
- **Permission และ Audit:** ใช้ permission ของ Nori Core, revision guard, explicit confirmation และบันทึก activity โดยระบุ source เป็น `chatgpt-mcp`
- **Settings → ChatGPT-MCP Tunnel:** จัดการ Tunnel ID, Runtime API Key และ Organization ID จากหน้าเว็บ Nori ได้ บันทึก แก้ไข ล้างค่า และตั้งใหม่ได้
- **Start/Stop MCP:** เริ่มและหยุด Tunnel client จากหน้า Settings พร้อมแสดงสถานะและ PID โดยไม่หยุด Nori Core
- **Credential security:** ส่ง API key ผ่าน standard input แทน command-line arguments เข้ารหัสด้วย Windows DPAPI CurrentUser และจำกัด ACL; ไม่ส่ง key กลับไปยัง UI หรือบันทึกใน profile/log
- **Local-only management:** API สำหรับจัดการ Tunnel settings อนุญาตเฉพาะ local client; endpoint ปลายทางของ Nori และ health listener ใช้ loopback
- **Portable Tunnel runtime:** รวม OpenAI tunnel-client v0.0.23 พร้อมตรวจ SHA-256, upstream LICENSE, dependency licenses, SPDX inventory และ checksum manifest
- **Lifecycle safety:** ตรวจ process identity ก่อนหยุด Tunnel และไม่จัดการ process จาก installation อื่น

## เริ่มใช้งาน

เปิด `NORI_CHATGPT_MCP_ENABLED=1` ใน `Config/Local.cmd` แล้ว Restart Nori จากนั้นเปิด **Settings → ChatGPT-MCP Tunnel** กรอก Tunnel ID, Runtime API Key และ Organization ID กดบันทึก แล้วกด Start MCP

Tunnel เป็น manual lifecycle ไม่เริ่มอัตโนมัติพร้อม Nori Core ดูขั้นตอนและข้อควรระวังใน [คู่มือตั้งค่า ChatGPT-MCP Tunnel](CHATGPT_MCP_TUNNEL_TH.md)

## ข้อจำกัดที่ทราบ

- การจัดการ Credential ใช้ Windows DPAPI CurrentUser จึงผูกกับ Windows account ที่บันทึกค่า
- การแก้ไข connection settings ต้อง Stop MCP ก่อน
- ChatGPT-MCP เป็น External Intelligence interface ไม่ใช่ Model Provider ของ Nori
- ต้องเปิด MCP endpoint ใน Config และ Restart Nori ก่อนเริ่ม Tunnel

## หลักฐานการตรวจสอบ

- Full regression suite: **492 tests, 490 passed, 0 failed, 2 skipped**; `npm test` exit code 0
- ChatGPT-MCP Tunnel HTTP/settings/manager tests: 5/5 ผ่าน
- ChatGPT-MCP provider และ tunnel contract tests: ผ่าน
- PowerShell integration: Save → DPAPI CurrentUser + ACL → Status → Clear ผ่าน; ตรวจยืนยันว่า credential file ไม่มี plaintext API key
- JavaScript syntax checks สำหรับ server, UI และ tunnel manager: ผ่าน
- PowerShell parser ตรวจสอบ management script: ผ่าน
- Portable qualification: packaged regression 61/61, Tunnel acceptance, Full Chrome/Headless Shell offline launch และ Browser E2E 1/1 ผ่าน
- Portable release ZIP: 502,451,379 bytes
- SHA-256: `1FC79BF3CB9C3E9F1503ED3C7977814E5F7B0C155E816A7D3C2FE42C9C29DB9A`
- ตรวจ ZIP แล้ว: มี Tunnel manager, Settings UI module และคู่มือครบ; ไม่มี `Config/Local.cmd`, User Data หรือ Tunnel credentials

