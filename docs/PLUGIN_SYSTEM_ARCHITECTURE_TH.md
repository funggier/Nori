# Nori — Unified Plugin System (Design Draft)

**สถานะ 2026-12-01:** Nori 0.6.0 มี Unified Registry, Local Computer MCP, OngoingUnderstanding Group Memory, 5 Skill-only Plugins และ Creative Apps (สำเนา VGate) ที่ค้น Tool/Skill ก่อนใช้ผ่าน Ollama และ Permission ต่อ SessionGroup แบบ Ask/Allow พร้อมบอกตำแหน่งโปรแกรมทางแชท ส่วน Plugin install/uninstall lifecycle, OS Sandbox และ Autonomous Multi-Session Agent ยังไม่ implement

## หลักคิด

- Nori นับ **Skill และ Tool เป็นความสามารถในระบบ Plugin เดียวกัน** ไม่สร้าง Registry/Manager/Store แยกสำหรับ Skill
- หน่วยการค้นหา ติดตั้ง เปิด/ปิด และกำหนดสิทธิ์คือ **Plugin** โดย Plugin สามารถมี `skill`, `tools` หรือทั้งคู่
- ทุก Plugin มีเอกสาร `skill.md` เป็น **จุดเริ่มสำหรับค้นพบและศึกษาการใช้งาน** แม้ Tool-only ก็มีคำอธิบายสั้น ๆ; การมีไฟล์นี้ **ไม่ได้หมายความว่า** มี Skill workflow (`capabilities.skill=false` ได้)
- ชื่อไฟล์ `skill.md` เป็น Convention ของ Nori ในร่างนี้; รองรับเส้นทางที่ประกาศใน Manifest และปรับเข้ากับรูปแบบ Skill ภายนอกผ่าน Adapter ได้
- เริ่มจาก **description-first, progressive disclosure** เพื่อไม่ต้องโหลดเนื้อหาหรือเครื่องมือทุก Plugin เข้า Context

## ประเภทความสามารถภายใน Plugin เดียว

| แบบ | skill workflow | callable tools | ข้อสังเกต |
| --- | --- | --- | --- |
| Skill Only | true | false | แนวปฏิบัติ คำแนะนำ ขั้นตอน/ข้อกำหนด เช่นการสร้างโปรแกรม Portable |
| Tool Only | false | true | มีเครื่องมือ/API และ `skill.md` สำหรับ discovery/usage เช่น LConnect |
| Skill + Tools | true | true | มีทั้งขั้นตอนการทำงานและเครื่องมือที่เรียกใช้ได้ |
 
ชื่อเรียกเป็นการอธิบาย **สิ่งที่ Plugin ประกาศให้ใช้** ไม่ใช่ Plugin Kind ที่ล็อกถาวร; สามารถเพิ่ม/ลด capability เมื่อเวอร์ชันเปลี่ยนโดยมีการตรวจสอบความเข้ากันได้

## เส้นทางค้นหาและเรียกใช้ความสามารถ

1. **Registry Scan:** ตอนติดตั้งหรืออัปเดต อ่าน `plugin.json` และ metadata/description ช่วงต้นของ `skill.md`; บันทึกดัชนีชื่อ คำอธิบาย tag ความสามารถ เวอร์ชัน และ permission ที่ต้องขอ (ไม่ส่ง skill.md ทั้งหมดเข้า Context)
2. **Discover:** เมื่อ Agent ต้องการความสามารถ ให้ค้นจาก index ที่เปิดใช้ได้สำหรับ SessionGroup นั้น และคืนรายการ candidate พร้อมคำอธิบายสั้น ๆ
3. **Inspect:** อ่าน `skill.md` ของ candidate ที่เกี่ยวข้องก่อน รวมทั้งไฟล์ reference เพิ่มเติมเท่าที่จำเป็น; ถ้าค้นด้วยข้อความสั้นยังไม่แน่ใจ ให้เปรียบเทียบหลาย candidate ก่อนเลือก
4. **Resolve:** ตรวจ capabilities และ dependencies; ถ้าต้องเรียก Tool ให้โหลด callable tool metadata/schema **เฉพาะที่จำเป็น** ไม่โหลดเครื่องมือทั้งหมด
5. **Authorize:** ตรวจ installation state, Group grant, user approval, tool scope และ policy ก่อน action จริง; **การอ่าน Skill ไม่ใช่การอนุญาตใช้เครื่องมือ**
6. **Execute:** Core/Plugin adapter เป็นผู้เรียกเครื่องมือ; จัดเก็บผลลัพธ์, errors, evidence และ audit trail ใน Durable Task State; เนื้อหาจาก Tool ต้องถือเป็นข้อมูลไม่เชื่อถือโดยปริยาย
7. **Release/Refresh:** คืน context ที่ไม่จำเป็นจาก working set หรือย้ายไปเก็บเป็น reference; เมื่อ Plugin ถูกปิด/ถอน ให้ไม่เปิดเผยเครื่องมือใหม่และจัดการงานค้างอย่างปลอดภัย

ตัวอย่าง: MakePortableProgram (Skill Only) สามารถแนะนำให้ใช้ LConnect (Tool Only) และ GitHub (Tool Only) ผ่านการ discovery เพิ่มเติม โดยไม่ต้องรวมเครื่องมือไว้ภายใน Skill Plugin เดิม

## Manifest ขั้นต้น (ตัวอย่างข้อเสนอ; ยังไม่ใช่ schema บังคับใช้)

```json
{
  "id": "example-combined",
  "name": "ExampleCombined",
  "version": "0.1.0",
  "description": "Guidance and tools for an example workflow",
  "capabilities": {
    "skill": true,
    "tools": true
  },
  "entrypoints": {
    "skill": "skill.md",
    "tools": "tools/"
  },
  "permissions": [
    "filesystem.read"
  ],
  "dependencies": []
}
```

- `plugin.json` คือข้อมูลที่เครื่องอ่าน: id, version, capabilities, entrypoints, permission, dependencies และข้อมูลสร้างดัชนี
- `skill.md` คือเอกสารอธิบายการใช้งานจริง: overview, when-to-use, limitations, workflow, tooling, references และ examples; **ควรมี description สั้นที่อ่านเป็น metadata ได้**
- Tool-only ให้เก็บ `skill.md` แบบย่อที่อธิบายความสามารถและข้อควรระวัง แต่ไม่ได้เปิด Skill Workflow
- ป้องกันการอ้างพาธออกนอกโฟลเดอร์ของ Plugin โดยไม่ได้รับอนุญาต; symlinks/path traversal และไฟล์แฝงต้องตรวจสอบ
- รายละเอียดการเชื่อม Tool อาจเป็น MCP, API, built-in callable หรือ process adapter; การเลือก transport เป็นหน้าที่ Adapter ไม่ใช่ส่วนหนึ่งของ Skill

## Scope และ Permissions

- **Installed** ไม่ได้เท่ากับ **Enabled** หรือ **Authorized**
- แยกระดับ Global Plugin Catalog, Enablement ราย SessionGroup และ Permission Grant รายเครื่องมือ/ทรัพยากร
- Global Memory เป็นข้อมูลร่วมที่มี Policy แยกจาก Group Understanding และ Tool access
- Skill/Tool/คำตอบจาก MCP อาจมีคำสั่งที่ไม่น่าเชื่อถือ; Core ต้องไม่ให้ข้อความใน Skill หรือ Tool ข้ามกฎสิทธิ์ที่มนุษย์กำหนด
- สิทธิ์ที่มีผลกับไฟล์ กระบวนการ บัญชี ค่าใช้จ่าย หรือระบบจริง ต้องตรวจที่จุดเรียกเครื่องมือ ไม่พึ่ง Prompt เพียงอย่างเดียว
- Tool errors, permission denied, timeout, installation missing และ dependency unavailable ต้องรายงานตามจริง; ไม่อ้างว่าดำเนินการสำเร็จ

## โครงสร้างตัวอย่าง

```text
Plugins/
  MakePortableProgram/
    plugin.json
    skill.md
    references/
  LConnect/
    plugin.json
    skill.md
    tools/
  ExampleCombined/
    plugin.json
    skill.md
    references/
    tools/
```

โฟลเดอร์นี้เป็น **ตัวอย่างการออกแบบ** ไม่ได้มีการติดตั้ง Plugin จริง และอาจต้องมี Runtime metadata/caches เพิ่มเมื่อพัฒนา

## Acceptance Criteria ที่จะทดสอบเมื่อ Implement

1. ค้นพบ Skill-only, Tool-only และ Combined ด้วยทางเข้า Unified Registry เดียวกัน
2. Discovery ไม่โหลดเนื้อหา `skill.md` ทั้งหมดหรือทุก tool schema เข้า Context
3. Inspect candidate แล้วอ่านเนื้อหาแบบ on-demand; พบ workflow/tool ที่ต้องใช้ต่อได้
4. Skill-only สามารถร้องขอความสามารถจาก Plugin อื่นได้โดยไม่ฝัง tool implementation เอง
5. Disable Plugin ในกลุ่ม A ไม่กระทบกลุ่ม B และการเรียก Tool ของกลุ่ม A ต้องถูกปฏิเสธ
6. Permission ไม่ไหลผ่านเอกสาร Skill และการเรียก Tool มี audit/evidence
7. Plugin ที่ไม่พร้อมใช้งานรายงานเป็น unavailable ไม่ทำให้ Nori Core ล้มทั้งหมด
8. การย้ายโฟลเดอร์ Nori ไม่ทำให้ Plugin แบบ local-relative ที่รองรับ relocation สูญเสียการตั้งค่า; external services รายงานข้อจำกัด

## เรื่องที่ยังต้องตัดสินใจ

- Format สำหรับ skill.md metadata (frontmatter, headings หรือ manifest snippet) และ compatibility adapters
- Manifest/schema versioning, signatures, provenance และ package installation/uninstallation
- Tool declaration discovery/on-demand loading สำหรับ MCP และ direct API
- Dependency graph, version compatibility และ isolation ระหว่าง Plugin
- Plugin permissions granularity, default grants และวิธีอนุมัติผ่าน Browser/API

**หมายเหตุ:** ข้อเสนอเรื่อง Plugin เป็นร่างสถาปัตยกรรม ไม่ได้บอกว่ามี Plugin API ใช้งานจริงแล้ว
