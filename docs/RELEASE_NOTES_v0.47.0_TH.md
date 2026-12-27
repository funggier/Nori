# Nori v0.47.0 — NoriCortex

## สิ่งที่เปลี่ยนจาก v0.46.1
- **NoriCortex** เป็นเจ้าของวงจรความจำใน Core: OngoingUnderstanding (ความเข้าใจปัจจุบันและ revisions), EpiWeave (ความรู้และหลักฐาน), Tool Experience (ทักษะการใช้เครื่องมือ) และ Profile Memory ที่มีอยู่เดิม ผู้ใช้เปิดดูผ่านเมนูเดียวและแก้ความเข้าใจผ่านบทสนทนา ไม่ต้องกำหนด Memory model, retention, เปิด/ปิดหรือแก้ record ด้วยตนเอง
- OngoingUnderstanding และ EpiWeave เปิดในฐานะบริการ Core เสมอ ไม่ปรากฏในรายการ Plugin ที่ผู้ใช้เปิด/ปิดได้; ยังใช้ compatibility adapter/tool IDs เดิมและเก็บฐานข้อมูลเดิม จึงไม่ลบข้อมูลหรือสร้างความจำซ้ำเพียงเพราะย้ายความรับผิดชอบมาเป็น Core. กรณี component หายให้แสดง unavailable ตามจริง
- การ consolidation ของ Scoped Session สร้างความรู้ private ที่มีหลักฐานจาก Session นั้นภายใน model call เดิม โดยไม่ป้อน backlog ของพี่น้องหรือทำให้ความรู้กลุ่มกลายเป็น Global โดยอัตโนมัติ. ทักษะและประวัติเดิมคงอยู่; legacy profile records อ่านได้โดย Core และการสกัด profile แบบ legacy แยกไว้สำหรับกลุ่มที่ยังไม่ได้เปิด Scoped Sessions
- Single: Child ใช้ provider/model เดียวกับ Main Chat จริง, ตั้งค่าตัวเลือก model ไม่ได้; ยังเก็บการตั้งค่า Parallel เดิม. Core ตรวจการเปลี่ยน model/ช่องทางระหว่าง Child ทำงานและปฏิเสธการส่ง model ขัดกับ Main ไม่ใช่เพียงการซ่อน UI
- Parallel: Group Settings มี Provider/Model picker จาก catalog เดียวกับ Chat, ตั้งค่า Default Subagent ได้; Child แต่ละตัวตั้งค่าได้เอง. เลือก ChatGPT-MCP เป็น Child ไม่ได้ถ้า Root ไม่ใช่ ChatGPT-MCP. Root MCP สามารถเลือกโมเดล Native ของ Child ได้; ถ้า Child เป็น MCP จะเข้าคิว External Inbox โดยไม่อ้างว่า Nori เรียกโมเดล Native หรือเสร็จงานแล้ว. Root อ่านผลจริงและที่มาของ assignment ได้
- Provider capacity ตั้งที่ Model Scheduler ระดับระบบ ส่วน SessionGroup ตั้ง Single/Parallel; ความสามารถ Parallel จริงขึ้นกับ RAM, CPU และ provider.

## การใช้งานและการอัปเกรด
- แตก Portable ใหม่ในโฟลเดอร์แยก. หยุดโปรแกรมก่อนย้ายหรือทำ ZIP ด้วย Stop-Nori.cmd; เก็บ Data/config ของงานเดิมและใช้วิธี backup/migration ที่ตรวจสอบได้
- หากต้องการ 4B + 2B: ตั้ง Model Scheduler เป็น Provider parallel, Ollama capacity 2, ตั้ง SessionGroup Parallel และ Main เป็น Qwen3.5:4b, Default Subagent เป็น Qwen3.5:2b. เลือก Context Window ตามทรัพยากรจริง; ทดสอบในครั้งนี้ที่ 8192 tokens ต่อโมเดล. Single จะใช้ Main model เท่านั้น
- ข้อมูลความจำเดิมไม่ต้องแปลงหรือคัดลอกด้วยตนเอง; NoriCortex แสดงประวัติที่บันทึกไว้. ถ้าความเข้าใจผิด ให้บอก Nori ในแชท

## หลักฐานและข้อจำกัด
- ชุดทดสอบ source หลังย้าย ownership/lifecycle ของ NoriCortex: 647 tests, 645 pass, 0 fail, 2 skip. Regression ทดสอบก่อน/หลังสำหรับ Single inheritance, MCP root/child, memory Core ownership/read-only, scoped one-call learning และไม่มีการดึง sibling backlog
- Actual Chromium ทดสอบ Single/Parallel model selectors, การไม่อนุญาต MCP Child จาก native root, scoped/external inbox, queue/safe pause/force stop, NoriCortex read-only และ Group/Provider settings; UI เลิกแสดง OU/EpiWeave เป็น Plugin ที่แก้โหมดได้ แต่ LocalComputer, WebAccess, CreativeApps ยังปรับสิทธิ์ Group ได้
- Actual Windows 10 + Ollama CPU: Qwen3.5:4b Main และ Qwen3.5:2b Child ผ่านการสนทนาสังเคราะห์จริงใน source Core แยก Data, 3 model calls ต่อ Session, terminal completed และคำตอบ marker ถูกทั้งสอง. Proxy วัด actual provider requests เริ่มพร้อมกันและ overlap สูงสุด 20.735 วินาที, total 77.6 วินาที. ทดสอบ Single effective Child เปลี่ยนเป็น 4b. ทดสอบซ้ำหลังรวม ownership/drain ของ Core และปรับ version เป็น v0.47.0 ผ่านอีกครั้งใน 59.0 วินาที, request overlap สูงสุด 13.901 วินาที, ทั้งสอง Session completed และ marker ตรง. เป็นหลักฐาน dispatch Parallel และจบงานทั้งคู่; ยังไม่ได้พิสูจน์ streaming token generation ซ้อนกันในเวลาเดียวกันทุกเฟสหรือความเร็วเพิ่มขึ้นทุก workload
- Cloud APIs และ ChatGPT-MCP transport ทดสอบผ่าน mock/fixture ในการรับรองโปรแกรม ไม่ใช่การเรียกโมเดล Cloud แบบเสียเงิน. Linux ยังไม่ได้รับรอง; ใช้บน Windows x64 เท่านั้นสำหรับ Portable นี้
- การรับรอง archive/CI และการเผยแพร่ต้องผ่าน exact commit, unmodified relocation smoke และ Stop-Move-Delete, ตรวจ source bytes, secret scan และ checksum ของ assets. ตรวจผลและ SHA ใน GitHub Release โดยไม่แก้ไข tag รุ่นเก่า

รายละเอียดสถาปัตยกรรมเพิ่มเติม: [NoriCortex และ Subagent Model Policy](NORI_CORTEX_AND_SUBAGENT_MODEL_POLICY_TH.md).
