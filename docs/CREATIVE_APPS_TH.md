# Creative Apps — คู่มือ Plugin สำหรับ Nori

**Creative Apps** คือชื่อใหม่ของ Plugin ที่คัดลอกจาก Runtime ของโปรเจกต์ VGate v0.1.5 (MIT) มาไว้ใน Nori ไม่ได้เปลี่ยนชื่อหรือลบ VGate ต้นฉบับที่ `T:\\Space\\Products\\MCPTools\\VGate` และไม่เรียกใช้ต้นฉบับนั้นตอนทำงาน

## เป้าหมายหลัก: บอกตำแหน่งโปรแกรมกับ AI ได้โดยตรง

เลือก SessionGroup แล้วเปิด **Plugins → SessionGroup Plugins & Permissions** ตั้ง **CreativeApps** เป็น **เปิดใช้งาน · Ask Before Use** หรือ **เปิดใช้งาน · Allow All** หลังยอมรับความเสี่ยง ตัวเลือกนี้บันทึกสถานะเปิดใช้งานและสิทธิ์พร้อมกันสำหรับทุก Session ในกลุ่ม

ในแชทที่เปิด checkbox **Tools** ให้บอก AI ด้วยภาษาปกติ เช่น

- “Blender ของผมอยู่ที่ `T:\\Apps\\Blender\\blender.exe` ช่วยจำตำแหน่งนี้ไว้”
- “โปรเจกต์ Godot อยู่ที่ `T:\\Projects\\MyGodotGame` ช่วยใช้ที่นี่ในการเชื่อมต่อ”
- “CLIP STUDIO PAINT อยู่ที่ `C:\\Program Files\\CELSYS\\CLIP Studio\\CLIPStudioPaint.exe`”
- “Unity Editor ผมอยู่ที่ `N:\\Unity\\6000.6.7f1\\Editor\\Unity.exe`”
- “โฟลเดอร์โปรเจกต์ MonoGame อยู่ที่ `T:\\Space\\Projects\\Games\\Sample`”

*พาธในตัวอย่างเป็นตัวอย่างรูปแบบข้อความ ไม่ยืนยันว่ามีอยู่ในเครื่องจริง*

### ขั้นตอนที่ Nori จะทำ

1. AI ค้น Creative Apps จากคำอธิบาย Plugin และอ่าน `skill.md`
2. AI ค้น Metadata/Schema ของ `creative_set_program_location` (ไม่ต้องเปิด Plugin เพื่อแสดง Metadata ใน UI)
3. AI แยกชื่อโปรแกรมกับพาธที่คุณบอก แล้วส่งคำขอใช้เครื่องมือ
4. Core ตรวจว่า SessionGroup เปิด Plugin แล้วหรือไม่ และใช้ **Ask Before Use / Allow All** ที่ Core; Ask จะแสดงชื่อ Tool, Arguments และพาธให้กดอนุมัติในแชท
5. Core ตรวจว่าเป็น **พาธสัมบูรณ์และมีไฟล์/โฟลเดอร์จริง** ก่อนบันทึก ไม่รันไฟล์ executable ที่คุณระบุ
6. บันทึกตำแหน่งไว้ใน `Data/Plugins/CreativeApps/locations.json`; หากโปรแกรมนั้นรองรับการส่งพาธให้ VGate ก็จะเรียก `vgate_provider_configure` และบันทึกค่าที่ `Data/Plugins/CreativeApps/provider-connections.json`
7. Nori ต้องตรวจสอบสถานะ `vgate_status` หรือ `vgate_provider_connections` อีกครั้งก่อนบอกว่า Connector พร้อมใช้; **การบันทึกพาธไม่เท่ากับการเชื่อม MCP ได้แล้ว**

## โปรแกรมที่รองรับ และความแตกต่างของการเชื่อม

| โปรแกรม | สิ่งที่บอก AI ได้ | สิ่งที่ Nori ทำได้จากพาธ | เงื่อนไขการใช้งาน MCP จริง |
|---|---|---|---|
| **Blender** | ตำแหน่ง `blender.exe` หรือโฟลเดอร์ติดตั้ง | ตรวจและจำพาธ | ต้องเปิด Blender MCP Add-on/Bridge และตั้ง Loopback Host/Port |
| **Unity** | ตำแหน่ง `Unity.exe` หรือโฟลเดอร์ติดตั้ง | ตรวจและจำพาธ | ต้องติดตั้ง Unity MCP Editor Package และให้ Connector ตรวจพบ Editor |
| **Godot** | โฟลเดอร์โปรเจกต์ที่มี `project.godot` | ตรวจไฟล์ และตั้ง `projectPath` ใน VGate | ต้องมี Godot MCP Toolkit/Bridge |
| **Roblox Studio** | ที่อยู่ Studio หรือโฟลเดอร์ | ตรวจและจำพาธ | ต้องให้ Roblox Studio MCP launcher ค้นหา Studio ได้ |
| **MonoGame** | โฟลเดอร์โค้ด/โปรเจกต์ (`purpose=project`) | ตั้ง `allowedRoot` ใน VGate | ต้องมี MonoGame/.NET SDK และสภาพแวดล้อมเครื่องมือ |
| **CLIP STUDIO PAINT** | ที่อยู่ `CLIPStudioPaint.exe` หรือโฟลเดอร์ที่มีไฟล์นี้ | ตรวจและตั้ง `executablePath` ใน VGate | ต้องใช้ Native Helper ที่ตรงกับ Windows และแอปจริง |

หากพาธที่บอกยังไม่เพียงพอต่อการตั้ง Connector (เช่น บอกตำแหน่ง `Godot.exe` แทนโฟลเดอร์โปรเจกต์) ระบบจะ **บันทึกไว้เป็น Location Hint เท่านั้น** พร้อมแจ้งส่วนที่ยังต้องระบุ ไม่เดาพาธขึ้นเองหรือรายงานว่าเชื่อมต่อสำเร็จ

## สิทธิ์และการจัดเก็บ

- Creative Apps Plugin **Disabled เป็นค่าเริ่มต้นทุก SessionGroup** แต่ดูคำอธิบาย, `skill.md`, Schema และ References ได้เสมอ
- **Ask Before Use:** ทุก Tool Call รวมการตั้งตำแหน่งต้องอนุมัติในแชทก่อนจริง
- **Allow All:** ต้องกดยอมรับความเสี่ยงก่อนเปิด AI สามารถเรียกเครื่องมือที่อาจแก้โปรเจกต์หรือ Application State ได้โดยไม่ถามซ้ำ
- การตั้งค่าพาธที่บันทึกอยู่ใน Nori `Data/Plugins/CreativeApps/` เป็น **ข้อมูลเฉพาะเครื่องแต่ใช้ร่วมกันหลาย SessionGroup** ส่วนการอนุญาตให้ใช้ Plugin เป็น **ราย SessionGroup**
- ไม่มี Credential/Tunnel/โปรแกรม Editor จริงรวมใน Portable ZIP; Runtime Gateway กับ Node Dependencies อยู่ภายใน Plugin
- การย้ายไปเครื่องใหม่ยังคงใช้ Nori ได้ แต่ที่อยู่ executable/Project/MCP Bridge ของเครื่องปลายทางอาจเปลี่ยน ต้องบอก Nori ใหม่
- ห้ามเปิด API ออก LAN/Internet เพราะ Nori ปัจจุบันยังไม่มี Authentication/OS Sandbox

## API และเครื่องมือ

- `GET /api/plugins?q=Creative` ค้น Metadata
- `GET /api/plugins/CreativeApps/skill` อ่าน Skill
- `GET /api/groups/:gid/plugins/CreativeApps/tools?q=...` ดู MCP Tool Metadata แม้ Disabled
- `PUT /api/groups/:gid/plugins/CreativeApps/enable` เปิด/ปิดราย Group
- `PUT /api/groups/:gid/plugins/CreativeApps/permission` เลือก ask/allow ราย Group
- `POST /api/groups/:gid/plugins/CreativeApps/prepare` และ `.../execute` ผ่าน Single-use Ticket
- AI ใช้ `nori_find_plugins` → `nori_read_skill` → `nori_find_tools({pluginId:'CreativeApps',query:'program location'})` → `nori_use_tool({pluginId:'CreativeApps',name:'creative_set_program_location',arguments:{provider:'blender',location:'...',purpose:'auto'}})`

## การทดสอบ

- `npm test`: ตรวจ metadata ขณะ disabled, Permission, Approval Ticket, การบอกพาธผ่าน Chat, การบันทึกข้อมูลแบบปลอดภัยและไม่เดาสถานะการเชื่อม
- `node tests/live-creative-gateway-smoke.js`: ใช้ VGate ที่คัดลอกมาโดยตรง อ่านสถานะ 6 Providers โดยไม่เปิดโปรแกรมภายนอก
- `node tests/live-creative-chat-smoke.js qwen3.5:4b`: ทดสอบ Ollama Model จริงเลือก Skill และ Tool ที่เหมาะสม แต่ใช้โฟลเดอร์ตัวอย่างชั่วคราวแยกจากเครื่องของผู้ใช้ และ **ไม่มีการแก้โปรเจกต์จริง**

**ข้อจำกัด:** มีความสามารถเชื่อม Runtime Gateway จริง แต่ยังไม่ได้ทดสอบกับ Editor/Bridge ที่เปิดทำงานจริงครบทั้งหกโปรแกรมในเครื่องนี้ การบอกพาธไม่ได้แทนการติดตั้ง Add-on หรือ Connector ที่โปรแกรมต้องใช้
