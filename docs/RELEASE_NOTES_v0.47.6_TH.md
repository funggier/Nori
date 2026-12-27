# Nori v0.47.6 - Adaptive Tool Context and Model Rounds

## สิ่งใหม่
- ใช้ Understanding Analysis เดิมเพื่อเลือกว่าจะส่งรายละเอียดเครื่องมือเต็มหรือยังไม่โหลด. ไม่ต้องเรียก classifier เพิ่ม. โมเดลรับรู้เสมอเมื่อมีเครื่องมือที่ได้รับอนุญาต และเรียก nori_load_tools เพื่อขอชุดเต็มทันทีใน Chat turn เดิมได้. ไม่มีการแบ่งประเภทหรือตัดเครื่องมือที่มีอยู่; schema และการ dispatch ของ Broker เดิมคงอยู่.
- การสนทนาที่ไม่ต้องโหลดเครื่องมือใช้ prompt ที่กระชับและมีช่องทาง metadata-only หนึ่งตัว. การเลือก deferred ไม่ใช่กฎห้ามใช้เครื่องมือ; ถ้าต้องการข้อมูลสด ตรวจสอบ หรือทำงาน สามารถเปิดชุดเครื่องมือเต็มได้. หากไม่แน่ใจหรือกำลังดำเนินงานที่ต้องใช้หลักฐาน/กู้คืน ให้ใช้ full; สิทธิ์ SessionGroup และ Provider ยังคงตรวจตาม Core เดิม.
- แยกการขอโหลด metadata ออกจาก tool effect; action ที่เสนอร่วมก่อนเห็น schema ไม่ถูก dispatch จนกว่าจะเสนอใหม่อย่างถูกต้อง. ข้อมูลใหม่จากผู้ใช้สามารถเปลี่ยนเส้นทางใน turn เดิม.
- แก้กรณี Analysis เลือก deferred แต่อนุมาน answer-first แล้วส่ง schema เต็มและเรียกโมเดลซ้ำโดยไม่จำเป็น. ไม่ลดสิทธิ์ในการแสดงคำตอบก่อนลงมือเมื่อผู้ใช้ต้องการจริง.
- หน้า Chat แสดง Provider-exposed Thinking แยกตามรอบ พร้อม phase Analysis, Model Round, Consolidation และเวลาที่ Runtime รายงาน. รอบที่ไม่มี Thinking จาก Provider แสดงเฉพาะ phase/status/เวลา ไม่สร้างข้อความความคิดขึ้นเอง. เก็บข้อมูลแยกต่อรอบในประวัติ; ข้อความเก่าแบบรวมยังอ่านได้.
- [ผลทดสอบจริง Qwen3.5:9B](BENCHMARK_v0.47.6_TH.md): คำทักทาย รอบตอบจริง 7,528 → 1,041 input tokens, 30 → 1 tool schema, prompt evaluation 136.18 → 14.79 วินาที. รอบทดลองหลังแก้ใช้เวลารวม 82.75 วินาที; เงื่อนไข warm model และ SessionGroup ต่างกัน จึงไม่อ้างเทียบ A/B แบบควบคุมสมบูรณ์.

- เพิ่ม Config `NORI_OLLAMA_NUM_THREAD` สำหรับ Ollama ทุก generation: ไม่ตั้งหรือ 0 จะไม่ส่งค่า override, ตัวอย่าง 10 เพื่อกำหนดจำนวน CPU threads ตามต้องการ. เปลี่ยน Config/Local.cmd แล้วเริ่ม Nori ใหม่; Ollama อาจโหลดโมเดลใหม่เมื่อค่าเปลี่ยน ไม่บังคับ CPU affinity และไม่รับประกันว่า thread มากขึ้นจะเร็วขึ้นเสมอ.

- เพิ่มโฟลเดอร์ `UtilityScripts` ใน Portable ZIP: `Start-Ollama-iGPU-On.cmd` และ `Start-Ollama-iGPU-Off.cmd` สำหรับเปิดหรือปิด iGPU/Vulkan เฉพาะ Ollama server ที่เริ่มจากสคริปต์ โดยไม่เปลี่ยน Environment Variables ถาวร ถ้าเซิร์ฟเวอร์เดิมยังตอบสนอง สคริปต์จะแจ้งให้ปิดเองก่อนและไม่หยุดงานที่กำลังทำอยู่ มี pause ให้ผู้ใช้อ่านข้อความก่อนปิดหน้าต่าง ดู [คู่มือภาษาไทย](../UtilityScripts/README_TH.md) การทดสอบใช้ Ollama จำลองเพื่อยืนยัน flags, environment, การป้องกัน server เดิม และ pause โดยไม่แก้ไข Ollama ที่กำลังทำงานจริง; ยังไม่ได้ยืนยันว่า iGPU ของทุกเครื่องสามารถเร่งโมเดลได้จริง

## ขอบเขต
ยังคง Understanding Analysis และ Consolidation, โปรไฟล์, หน่วยความจำ, permission และ Core lifecycle เดิม. ไม่เพิ่มกฎห้ามใช้เครื่องมือ ไม่เปลี่ยนเวลาทำงานสูงสุด ไม่ตัด NoriComputer Live Browser Window ของ v0.47.5. ทดสอบ Source, Portable, CI และ Windows lifecycle เป็น gate แยกก่อนเผยแพร่. ไม่มี benchmark งานโมเดลขนาดใหญ่ในรุ่นนี้. Release metadata ระบุ commit, CI, SHA-256 และผลตรวจรับ exact artifact.


- การตรวจ UI เพิ่มเติมพบว่า smoke test `live-conversational-autonomy-ui-smoke.mjs` ตรวจ sidebar Thinking history รุ่นเก่าที่เลิกใช้แล้ว; ทดสอบซ้ำบน ZIP v0.47.5 เดิมพบ timeout ที่ `activityThinkingOlder` เหมือนกัน จึงไม่ใช่ regression ใหม่ และไม่ใช่ gate Portable เดิม. รุ่นนี้ตรวจ per-round Thinking ใน Chat timeline จริงด้วย smoke ใหม่ รวมการโหลดซ้ำและความเข้ากันได้ของข้อความ Thinking เดิม โดยไม่แก้หรือลบ smoke เดิม.