# ตั้งค่า ChatGPT-MCP Secure Tunnel ใน Nori

Nori รองรับการเชื่อม ChatGPT Web เข้ากับ Nori Core ผ่าน OpenAI Secure MCP Tunnel โดยใช้ MCP Streamable HTTP ไปยัง endpoint แบบ loopback ของ Nori

## เงื่อนไขก่อนใช้งาน

1. ใช้ Nori บน Windows x64 และมีไฟล์ `Runtime\\Tunnel\\tunnel-client.exe` จาก Portable package
2. ให้ Nori ทำงานบน Windows x64 และใช้ Loopback (127.0.0.1) สำหรับ MCP endpoint ภายในเครื่อง
3. ตรวจว่ามี Tunnel client ใน Portable package

## ตั้งค่าผ่านหน้าเว็บ

1. เปิดหน้าเว็บ Nori บนเครื่องที่รัน Nori
2. ไปที่ **Settings → ChatGPT-MCP Tunnel**
3. กรอกข้อมูล:
   - **Tunnel ID** — ID ของ Tunnel ที่สร้างไว้กับ OpenAI
   - **Runtime API Key** — API key สำหรับ Secure MCP Tunnel
   - **Organization ID** — OpenAI Organization ID
   - **MCP Server Port** — พอร์ต Loopback ที่ ChatGPT ใช้เชื่อมต่อ MCP (1024–65535, ค่าเริ่มต้น 8899)
4. ตรวจสอบค่า MCP Server Port และข้อมูลการเชื่อมต่อให้ถูกต้อง
5. กด **บันทึก** เพื่อบันทึกการตั้งค่า Nori จะเริ่มเชื่อมต่อ Tunnel ให้อัตโนมัติทันทีเมื่อบันทึกสำเร็จ และจะเชื่อมต่อใหม่เมื่อเริ่ม Core ครั้งถัดไป; หากต้องการหยุด ให้กด **ตัดการเชื่อมต่อ**

หน้า Settings แสดงสถานะการทำงานและ PID เมื่อ Tunnel ทำงานอยู่ กด **Disconnect** เพื่อหยุดเฉพาะ Tunnel client โดยไม่หยุด Nori Core

หากต้องการปิด Nori ทั้งชุดเพื่อ ZIP, ย้าย หรือลบโฟลเดอร์ ให้ใช้ `Stop-Nori.cmd` ที่โฟลเดอร์หลักแทน ปุ่ม Disconnect ใน Settings หยุดเฉพาะ Tunnel เท่านั้น `Stop-Nori.cmd` จะหยุด Nori Core และ Process Tree ก่อน จากนั้นหยุด Tunnel client ที่ตรงกับ Executable/Profile ของ Installation นี้ แม้ Core จะปิดไปก่อนแล้ว พร้อมตรวจว่า Process และ Runtime markers ของ Tunnel ถูกปิด/ลบแล้ว หากสคริปต์รายงานข้อผิดพลาดหรือยังมี Process ค้าง อย่าเพิ่ง ZIP หรือย้ายโฟลเดอร์

หากเปลี่ยน Tunnel ID หรือ Organization ID ให้ Stop MCP ก่อน แล้วแก้ไขและบันทึกใหม่ หากต้องการเปลี่ยน API key ให้กรอก key ใหม่; หากเว้นช่อง API key ว่างไว้ Nori จะเก็บ credential เดิมไว้

ปุ่ม **ล้างการตั้งค่า** ใช้ลบ Tunnel ID, Organization ID, credential และ profile ที่ Nori สร้างไว้ ต้อง Stop MCP ก่อนจึงจะล้างได้ หลังล้างสามารถกรอกข้อมูลและบันทึกใหม่ได้

## การเก็บรักษา Credential

- Runtime API key ถูกส่งจาก Nori ไปยัง PowerShell ผ่าน standard input ไม่ใส่ใน command-line arguments
- Nori เข้ารหัส API key ด้วย Windows DPAPI CurrentUser และจำกัด ACL ให้เฉพาะ Windows user ปัจจุบันกับ SYSTEM
- API key ไม่ถูกส่งกลับไปยังหน้าเว็บหลังบันทึก และไม่ถูกเขียนลง YAML profile หรือ log
- การอ่านและแก้ไข Tunnel settings ผ่านหน้าเว็บอนุญาตเฉพาะ local client บนเครื่อง Nori
- Tunnel health listener bind เฉพาะ 127.0.0.1
- Nori ตรวจสอบ process identity ก่อน Stop เพื่อไม่หยุด Tunnel client ของโปรแกรมอื่น

เมื่อ ZIP แล้ว Extract ในเครื่องเดิม ACL ของ NTFS อาจไม่ติดไปกับ Archive; Nori จะตรวจและ re-harden ACL ของโฟลเดอร์ Credential ก่อนถอดรหัสอัตโนมัติ โดยยังจำกัดสิทธิ์เฉพาะ Windows user ปัจจุบันและ SYSTEM การถอดรหัส DPAPI ยังผูกกับ Windows CurrentUser เดิม ดังนั้นหากย้ายไปอีกเครื่องหรือ Windows account ต้องตั้งค่า Runtime API key ใหม่

## การทำงานและการแก้ปัญหา
Nori ใช้ MCP แบบ Static Credential ผ่านช่องทาง `main` เท่านั้น จึงกำหนด `control_plane.poll_channels: [main]` เพื่อไม่ให้การ Poll รอ Startup OAuth/Harpoon catalog ที่ Nori ไม่ได้ใช้งาน ส่วนการตรวจสุขภาพช่วงเริ่มต้นรอได้สูงสุด 60 วินาที เพราะ Poll ครั้งแรกอาจใช้เวลา 30 วินาทีและมี deadline guardrail เพิ่มอีก 5 วินาที ต้องตรวจให้ Control Plane Poll สำเร็จจริงก่อนรายงานว่า Tunnel พร้อมใช้งาน จากนั้นจึง Refresh tools ใน ChatGPT Connector

- **เชื่อมต่อ Tunnel ไม่ได้:** ตรวจ Tunnel ID, Organization ID, Runtime API Key, MCP Server Port และ Tunnel client ใน Portable package
- **NORI_NOT_RUNNING:** เริ่ม Nori Core ก่อน
- **CHATGPT_MCP_UNAVAILABLE:** ตรวจ MCP endpoint ในเครื่องและพอร์ตของ Nori
- **TUNNEL_CLIENT_MISSING:** ใช้ Portable package ที่มี Tunnel client หรือสร้าง package ใหม่
- **CREDENTIAL_DECRYPT_FAILED:** ตั้งค่า Runtime API key ใหม่ภายใต้ Windows account ที่ใช้งาน
- **TUNNEL_ID_ALREADY_ACTIVE:** ตรวจว่ามี Tunnel client จาก installation อื่นใช้ Tunnel ID เดียวกันอยู่หรือไม่

Tunnel lifecycle ถูกจัดการผ่านหน้า Settings ของ Nori: เมื่อมีการตั้งค่าและ Credential ครบ Nori จะเริ่ม Tunnel อัตโนมัติหลัง MCP loopback listener พร้อม ส่วน `Stop-Nori.cmd` เป็นการปิดทั้ง Installation โดยหยุด Core, Process Tree และ Tunnel ที่ตรงกับ Executable/Profile ของโฟลเดอร์นั้น รวมถึงกรณีที่ Core หยุดไปก่อนแล้ว ต้องตรวจผล STOPPED และไม่มี Process/Listener ของ Nori ค้างก่อน ZIP หรือย้ายโฟลเดอร์ ต้องไม่ใช้ Tunnel ID เดียวกันจาก Tunnel client หลายตัวพร้อมกัน

## Portable และ Third-party

Portable package ใช้ OpenAI `tunnel-client` v0.0.23 สำหรับ Windows AMD64 พร้อม upstream LICENSE, dependency license inventory, SPDX inventory และ checksum manifest อยู่ใน `third_party/tunnel-client` โดย Build จะตรวจสอบ SHA-256 ของ archive และ binary ก่อนนำเข้า package

ไฟล์ตั้งค่าและ credential อยู่ใน `Data/Runtime/ChatGPT-MCP-Tunnel` และไม่ควรถูกนำไป Commit หรือรวมใน Release ZIP
