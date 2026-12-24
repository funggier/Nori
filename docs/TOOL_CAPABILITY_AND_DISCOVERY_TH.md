# Nori — Model Capability, Tool Discovery และ Resource Safety

เอกสารนี้อธิบายพฤติกรรมปัจจุบันของ Nori Core สำหรับ Model Provider, Tool Broker และ ChatGPT-MCP External Intelligence.

## 1. ความสามารถของ Model Provider เป็นข้อมูลแบบ Tri-state

Nori ตรวจ Tool Calling capability แยกตาม Provider และ Model โดยแสดงผลเป็น 3 สถานะ:

| สถานะ | ความหมาย | ผลต่อ Tool Calling |
|---|---|---|
| `supported` | Provider ประกาศชัดเจนว่ารองรับ Tool Calling | อนุญาตให้ส่ง Tool schemas ตามการตั้งค่า Chat และสิทธิ์ |
| `unsupported` | Provider ประกาศชัดเจนว่าไม่รองรับ | ไม่ส่ง Tool schemas ให้ Model ใน Chat turn นั้น |
| `unknown` | ไม่มีข้อมูล, ไม่ได้ประกาศ capability หรือ lookup ล้มเหลว | ไม่สรุปว่า unsupported; ยังคงใช้กติกา Chat/Plugin/Permission ตามปกติ |

มีเพียงค่า `toolsAvailable === false` ที่ทำให้ Nori ปิด Model Tool Calling. ค่า `null`, `undefined` หรือ lookup error ต้องไม่ถูกแปลงเป็น unsupported. การหยุดหรือยกเลิกโดยผู้ใช้ยังคงมีผลตามปกติ.

สถานะนี้แสดงใน Conversation Activity เมื่อเริ่ม Chat turn และแยกจาก:
- Tool Broker มีอยู่และตอบสนองหรือไม่
- Plugin เปิดใช้งานใน SessionGroup หรือไม่
- Permission เป็น Ask, Allow หรือ Disabled
- ผู้ใช้ปิด Tools สำหรับ Chat turn นั้นหรือไม่

การที่ Model รองรับ Tool Calling ไม่ได้หมายความว่า Broker พร้อมใช้งานหรือได้รับสิทธิ์ Execute.

## 2. Provider-neutral Tool Discovery

Nori มี Canonical Tool Catalog ที่อ่าน Broker ทุกตัวโดยไม่ผูกกับ Model Provider:
- LocalComputer
- CreativeApps
- WebAccess
- EpiWeave
- SearXNG

`nori_find_tools(pluginId='all')` และ ChatGPT-MCP `nori_discover_tools(pluginId='all')` ใช้ Catalog กลางชุดเดียวกัน พร้อม Plugin ID และ JSON Schema จริง. การค้นหามี pagination และการค้นหาล้มเหลวของ Broker หนึ่งตัวจะไม่ซ่อนเครื่องมือของ Broker อื่น.

แต่ละ Broker รายงาน:
- `available`: Broker discovery สำเร็จหรือไม่
- `total`: จำนวน Tool ที่ค้นพบ
- `error`: สาเหตุที่ตรวจพบเมื่อไม่พร้อม
- `remediation`: แนวทางตรวจสอบ/กู้คืนที่ตรงกับกรณี

`remediation` ไม่ใช่การรับรองว่าการแก้ไขสำเร็จ. หลังเปลี่ยน Plugin, Configuration หรือ Connection ต้อง refresh discovery และตรวจผลจริงอีกครั้ง.

### Broker unavailable

กรณีไม่มี Broker package: ตรวจว่า Plugin package อยู่ใต้ `Plugins/<PluginId>` ของ Nori installation แล้ว restore/reinstall และ restart Core.

กรณี Broker ตอบ error: ตรวจ Installation, Configuration, Connection และ Runtime health ของ Plugin นั้น. ใช้ Status/Connection Tool ของ Plugin เมื่อมีให้ใช้ แล้ว refresh discovery. Broker อื่นยังค้นหาและใช้งานได้ตามสิทธิ์ของตน.

## 3. ChatGPT-MCP ไม่ขึ้นกับความสามารถของ Nori Model

ChatGPT-MCP เป็น External Intelligence channel ที่เรียก Nori Core ผ่าน MCP โดยตรง ไม่ได้เรียก Nori Model Provider. ดังนั้นการเลือก Model ที่ไม่รองรับ Tool Calling ไม่ได้ปิด:
- ChatGPT-MCP Tunnel
- MCP `tools/list`
- `nori_discover_tools` และการอ่าน JSON schemas
- การ Prepare/Execute ผ่าน Nori Core ตาม Permission/Governance

การค้นพบ Tool ไม่ได้ให้สิทธิ์ Execute. การ Execute ยังต้องผ่าน Plugin enablement, SessionGroup permission, live schema validation, single-use ticket และ Effect Journal ของ Nori Core.

## 4. Uncertain Effect และ Resource Identity

Nori บันทึก Effect ก่อนส่ง mutation ออกไป. ถ้าผลลัพธ์ไม่ยืนยัน จะไม่ replay side effect อัตโนมัติ.

การ block ผลกระทบที่ไม่แน่นอนใช้ resource identity เมื่อระบุได้จาก schema/implementation จริง:
- LocalComputer: ใช้ readback descriptor สำหรับไฟล์/Directory/Git ref ที่ตรวจกลับได้; กรณีอื่นใช้ hashed path/repository scope เมื่อมี path ชัดเจน.
- CreativeApps: การตั้งค่า Program Location และ VGate Provider ใช้ Provider ID เป็น resource identity. Blender, Unity, Godot, Roblox, MonoGame และ CLIP STUDIO PAINT จึงไม่ block กันข้าม Provider.
- EpiWeave: ใช้ `dedupeKey` สำหรับ claim ที่มี stable identity และ `candidateId` สำหรับ Workspace hypothesis transfer. Batch ingest ที่มีหลาย claim หรือไม่มี stable key ไม่ถูกเดาเป็น resource เดียว.
- WebAccess: Download ใช้ source URL เป็น scope ที่ทราบ; ไฟล์ปลายทางถูกสร้างด้วย unique ID. Browser interaction ที่ไม่มี identity แน่นอนไม่ถูกเดาเป็น file resource.

Opaque nested arguments ของ CreativeApps/VGate ไม่ถูกตีความเป็น path โดยพลการ. หากไม่มี resource identity Nori ยังคงบันทึก uncertain receipt และ block exact replay ด้วย fingerprint; จะไม่อ้างว่าสามารถระบุ resource conflict ที่ไม่ทราบได้.

## 5. LAN Launcher ตัวอย่างพอร์ต 8898

ไฟล์ `Start-Nori-8898.cmd` เป็นทางเลือกสำหรับเริ่ม Nori ผ่าน LAN บนพอร์ต 8898 และเปิด ChatGPT-MCP. ค่าภายในไฟล์เป็นตัวอย่างที่ต้องแก้ให้ตรงกับเครื่องและเครือข่ายจริง.

**LAN password ใน Launcher เป็นค่าเริ่มต้นที่เปิดเผยได้จาก Release ไม่ใช่ Secret. เปลี่ยนก่อนใช้กับเครือข่ายที่มีผู้ใช้อื่น.** สามารถกำหนดค่าทับผ่าน `Config/Local.cmd` ซึ่ง Launcher โหลดหลังค่าเริ่มต้น. LAN HTTP Basic ไม่เข้ารหัส Traffic; ใช้เฉพาะเครือข่ายส่วนตัวที่เชื่อถือได้ ห้ามเปิด Port Forward หรือ Internet.

ดูรายละเอียดใน [Config และ LAN Guide](CONFIG_TH.md) และ [ChatGPT-MCP Provider Guide](CHATGPT_MCP_PROVIDER_TH.md).
