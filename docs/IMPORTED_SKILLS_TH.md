# Nori — Imported Skill-only Plugins (2026-12-01)

## แหล่งที่มาและขอบเขต

คัดลอกเนื้อหา `skill.md` **จาก Skills ที่ติดตั้งใช้งานจริงใน ChatGPT ของผู้ใช้** และไฟล์อ้างอิงที่แสดงในรายการไฟล์ของ Skill นั้น ๆ ลงใน `Plugins/<PluginID>/` ของ Nori ตามต้นฉบับ ณ วันที่นำเข้า ไม่สร้างคำแนะนำแทน Skill เองหรือแปลงเป็นเครื่องมือที่ไม่มีอยู่จริง

| Plugin ID | ประเภท | ไฟล์อ้างอิง | ใช้เมื่อ |
| --- | --- | --- | --- |
| ThinkingCNX | Skill-only | 3 | ใช้ Goal → Reflection และการพิสูจน์ผลลัพธ์ในงานหลายขั้นตอน |
| ThinkingAR | Skill-only | 3 | เลือกระดับความลึก/ความเข้มของการตรวจสอบแบบปรับตามความเสี่ยง |
| ThinkingEVO | Skill-only | 5 | ปรับปรุงผลลัพธ์แบบรอบต่อรอบอย่างมีหลักฐาน |
| MakePortableProgram | Skill-only | 4 | ตรวจข้อกำหนด Portable/Relocatable, ข้อจำกัด, Packaging และการย้ายโฟลเดอร์ |
| MakeModularProgram | Skill-only | 8 | ประเมินความเหมาะสมของการแยก Module, lifecycle, dependencies, contracts |

**ทั้งหมด: 5 Plugin / 5 ไฟล์ `skill.md` / 23 ไฟล์อ้างอิง** มี `plugin.json` ประกาศ `capabilities.skill=true`, `capabilities.tools=false`, ไม่มีเครื่องมือหรือ Permission ที่ขอเอง

## วิธีใช้กับ SessionGroup

1. เปิด Nori ที่ `http://127.0.0.1:8787/` → เลือก SessionGroup → **Plugins**
2. ดูรายการทั้งห้า อ่าน `skill.md` หรือ **เอกสารอ้างอิง** ที่แยกไว้ได้เสมอ แม้ปิด Plugin ในกลุ่ม
3. **Skill-only Plugin เปิดให้ Agent ใช้ได้เป็นค่าเริ่มต้น** ต่อ SessionGroup และกด Disable/Enable สำหรับแต่ละกลุ่มได้ โดยไม่กระทบกลุ่มอื่นและไม่ลบเนื้อหา Skill/ข้อมูลในกลุ่ม
4. ในช่องแชทเปิด **Tools** (หมายถึงระบบค้นความสามารถ Unified Plugin ทั้ง Skill/Tool) แล้วส่งคำขอ เช่น “ออกแบบและทดสอบโปรแกรมแบบ Portable โดยใช้ MakePortableProgram”
5. Agent ค้นหา Plugin ผ่านคำอธิบาย → อ่าน `skill.md` ที่พบ → อ่านไฟล์ใน `references/` หรือ `assets/` เมื่อจำเป็น → ทำงานและตอบตามเอกสาร; การอ่าน Skill เป็น **Read-only** ไม่มี Approval Ticket
6. ถ้า Skill ต้องใช้เครื่องมือจริงในการทำงาน Agent ต้องค้น Plugin ที่มี Tool แยกต่างหาก เช่น Local Computer และได้รับ Permission ตาม SessionGroup ก่อนเรียกใช้

## ความปลอดภัย / ความถูกต้อง

- การค้น Metadata และอ่านเอกสารทำได้แม้ Plugin ถูก Disable; แต่ Agent ไม่สามารถนำ Skill ที่ Disabled ไปใช้ผ่าน `nori_read_skill`
- Nori อ่านไฟล์เสริมเฉพาะชื่อใน `plugin.json.references` ผ่าน **Allowlist**, ปฏิเสธ `../`, เส้นทางสัมบูรณ์ และการผ่าน symlink ออกนอก Plugin; ไฟล์ขนาดเกินขอบเขตไม่เปิดอ่าน
- มี `GET /api/plugins/:id/files` และ `GET /api/plugins/:id/file?path=...` สำหรับการอ่าน Reference; ทุกอย่างผ่าน Core API ไม่ผูกกับหน้าเว็บ
- Agent ใช้ `nori_read_plugin_file(pluginId,path)` หลังจากค้นและอ่าน `skill.md` แล้ว Core ตรวจสถานะของ SessionGroup ซ้ำก่อนอ่าน `skill.md` และไฟล์อ้างอิงทุกครั้ง การปิด Skill ระหว่างแชทจึงหยุดการอ่านไฟล์เพิ่มเติม
- **ข้อสำคัญ:** Skill เป็นคำแนะนำการทำงาน ไม่สามารถเปลี่ยนความสามารถของ Ollama, เพิ่ม Thinking Tokens จริง, เพิ่ม Tool Permission หรือให้ Nori ทำงานเบื้องหลังได้ด้วยตนเอง
- การใช้ `MakePortableProgram` เป็น Skill ไม่ได้ยืนยันว่าโปรแกรมทุกส่วน Portable; ยังต้องทดสอบ Runtime/Package/Relocation จริง
- การทำ `MakeModularProgram` เป็น Skill ไม่ได้แปลว่าทุกส่วนควรแยกเป็น Module; ต้องประเมินความเหมาะสมตามต้นฉบับ
- เนื้อหาต้นฉบับนำเข้าจาก Skills ที่ติดตั้งสำหรับการใช้งานในโปรเจกต์นี้; **การเผยแพร่ต่อสาธารณะต้องตรวจสอบเงื่อนไขสิทธิ์ของต้นฉบับแต่ละ Skill ก่อน** ไม่กล่าวอ้างว่าเป็น MIT เพราะไม่พบ License ครบในไฟล์ Skill

## พื้นที่ไฟล์

`Plugins/ThinkingCNX/`, `Plugins/ThinkingAR/`, `Plugins/ThinkingEVO/`, `Plugins/MakePortableProgram/`, `Plugins/MakeModularProgram/`

รวมอยู่ใน Portable ZIP ของ Nori ไม่ใช่ลิงก์ไปยัง ChatGPT Skills เดิมตอน Runtime; ย้ายโฟลเดอร์ Nori แล้ว Skill ยังอ่านได้โดยไม่ต้องติดตั้ง ChatGPT Plugin บนเครื่องปลายทาง

## ข้อจำกัดที่ยังเหลือ

- OngoingUnderstanding MCP ภายนอกยังไม่ได้รวมกับ SessionGroup โดยตรง (Nori ยังมี Local Understanding เดิม)
- AI จะเลือกใช้ Skill เมื่อค้นพบว่าตรงโจทย์; ไม่ได้รับประกันว่าจะเรียก Skill ทุกครั้งหรือทำงานทุกข้อที่ Skill เขียนไว้โดยอัตโนมัติ
- Nori ยังไม่มีระบบอัปเดต Skill จากต้นฉบับแบบอัตโนมัติ/เปรียบเทียบเวอร์ชัน; การเปลี่ยนต้นฉบับใน ChatGPT จะไม่เปลี่ยนชุดที่ถูกคัดลอกมาแล้ว

## ThinkingDesignForGrowth (2026-12-17)

เพิ่ม DFG เป็น Skill-only Plugin จาก https://github.com/funggier/ThinkingDesignForGrowth (commit 2ed85695c7b7cc6e256a7b70df9ea9d912bc0613) เก็บ skill.md และ references/examples.md ตรงกับต้นฉบับ เปิดใช้เป็นค่าเริ่มต้นและปิดแยกตาม SessionGroup ได้ เรียกด้วย @DFG หรือ @ThinkingDesignForGrowth; สามารถใช้ @CNX @AR @EVO @DFG พร้อมกันได้ โดยชื่อ Plugin ID เดิมไม่เปลี่ยน การอ้างถึง Skill ไม่ให้สิทธิ์ Tool เพิ่มเติม
