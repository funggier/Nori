# ตั้งค่า ChatGPT-MCP Secure Tunnel ใน Nori

Nori รองรับการเชื่อม ChatGPT Web เข้ากับ Nori Core ผ่าน OpenAI Secure MCP Tunnel โดยใช้ MCP Streamable HTTP ไปยัง endpoint แบบ loopback ของ Nori

## เงื่อนไขก่อนใช้งาน

1. ใช้ Nori บน Windows x64 และมีไฟล์ `Runtime\\Tunnel\\tunnel-client.exe` จาก Portable package
2. เปิด ChatGPT-MCP endpoint ใน `Config/Local.cmd`:

```cmd
set "NORI_CHATGPT_MCP_ENABLED=1"
```

3. Restart Nori หลังเปลี่ยนค่า Config
4. ให้ Nori ทำงานบน Loopback (127.0.0.1) เพื่อให้ Tunnel เชื่อมต่อไปยัง MCP endpoint ภายในเครื่อง

## ตั้งค่าผ่านหน้าเว็บ

1. เปิดหน้าเว็บ Nori บนเครื่องที่รัน Nori
2. ไปที่ **Settings → ChatGPT-MCP Tunnel**
3. กรอกข้อมูล:
   - **Tunnel ID** — ID ของ Tunnel ที่สร้างไว้กับ OpenAI
   - **Runtime API Key** — API key สำหรับ Secure MCP Tunnel
   - **Organization ID** — OpenAI Organization ID
4. กด **บันทึก**
5. กด **Start MCP** เพื่อเริ่ม Tunnel และรอให้ readiness กับ control-plane health check ผ่าน

หน้า Settings แสดงสถานะการทำงานและ PID เมื่อ Tunnel ทำงานอยู่ กด **Stop MCP** เพื่อหยุดเฉพาะ Tunnel client โดยไม่หยุด Nori Core

หากเปลี่ยน Tunnel ID หรือ Organization ID ให้ Stop MCP ก่อน แล้วแก้ไขและบันทึกใหม่ หากต้องการเปลี่ยน API key ให้กรอก key ใหม่; หากเว้นช่อง API key ว่างไว้ Nori จะเก็บ credential เดิมไว้

ปุ่ม **ล้างการตั้งค่า** ใช้ลบ Tunnel ID, Organization ID, credential และ profile ที่ Nori สร้างไว้ ต้อง Stop MCP ก่อนจึงจะล้างได้ หลังล้างสามารถกรอกข้อมูลและบันทึกใหม่ได้

## การเก็บรักษา Credential

- Runtime API key ถูกส่งจาก Nori ไปยัง PowerShell ผ่าน standard input ไม่ใส่ใน command-line arguments
- Nori เข้ารหัส API key ด้วย Windows DPAPI CurrentUser และจำกัด ACL ให้เฉพาะ Windows user ปัจจุบันกับ SYSTEM
- API key ไม่ถูกส่งกลับไปยังหน้าเว็บหลังบันทึก และไม่ถูกเขียนลง YAML profile หรือ log
- การอ่านและแก้ไข Tunnel settings ผ่านหน้าเว็บอนุญาตเฉพาะ local client บนเครื่อง Nori
- Tunnel health listener bind เฉพาะ 127.0.0.1
- Nori ตรวจสอบ process identity ก่อน Stop เพื่อไม่หยุด Tunnel client ของโปรแกรมอื่น

Credential ที่เข้ารหัสด้วย DPAPI CurrentUser ใช้ได้ภายใต้ Windows account เดิมเท่านั้น หากย้าย Nori ไปอีกเครื่องหรือ Windows account ต้องตั้งค่า credential ใหม่

## การทำงานและการแก้ปัญหา

- **Start MCP ไม่ได้:** ตรวจว่าเปิด `NORI_CHATGPT_MCP_ENABLED=1` และ Restart Nori แล้ว
- **NORI_NOT_RUNNING:** เริ่ม Nori Core ก่อน
- **CHATGPT_MCP_UNAVAILABLE:** ตรวจ MCP endpoint ในเครื่องและพอร์ตของ Nori
- **TUNNEL_CLIENT_MISSING:** ใช้ Portable package ที่มี Tunnel client หรือสร้าง package ใหม่
- **CREDENTIAL_DECRYPT_FAILED:** ตั้งค่า Runtime API key ใหม่ภายใต้ Windows account ที่ใช้งาน
- **TUNNEL_ID_ALREADY_ACTIVE:** ตรวจว่ามี Tunnel client จาก installation อื่นใช้ Tunnel ID เดียวกันอยู่หรือไม่

Tunnel lifecycle เป็นแบบ manual/optional: Nori จะไม่ Start/Stop Tunnel อัตโนมัติเมื่อเปิดหรือปิด Core และต้องไม่ใช้ Tunnel ID เดียวกันจาก Tunnel client หลายตัวพร้อมกัน

## Portable และ Third-party

Portable package ใช้ OpenAI `tunnel-client` v0.0.23 สำหรับ Windows AMD64 พร้อม upstream LICENSE, dependency license inventory, SPDX inventory และ checksum manifest อยู่ใน `third_party/tunnel-client` โดย Build จะตรวจสอบ SHA-256 ของ archive และ binary ก่อนนำเข้า package

ไฟล์ตั้งค่าและ credential อยู่ใน `Data/Runtime/ChatGPT-MCP-Tunnel` และไม่ควรถูกนำไป Commit หรือรวมใน Release ZIP
