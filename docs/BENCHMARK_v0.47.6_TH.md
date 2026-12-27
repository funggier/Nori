# Benchmark v0.47.6: Adaptive Tool Context (ภาษาไทย)

วันที่ 27 ธันวาคม 2026, Windows 10 Pro 22H2 x64, Qwen3.5:9B / Ollama บนเครื่องจริงของผู้ใช้

## เป้าหมาย
ลดข้อมูล schema เครื่องมือสำหรับการสนทนาที่ไม่ต้องใช้เครื่องมือ โดยโมเดลยังรู้ว่าชุดเครื่องมือเต็มเข้าถึงได้และขอโหลดเองทันทีเมื่อจำเป็น ไม่มีการเพิ่มเพดานเวลาของ Nori และไม่ปิดเครื่องมือด้วยกฎตามประเภทคำถาม.

## โจทย์
ข้อความเดียว: “สวัสดีครับ” เปิดสิทธิ์เครื่องมือ, Thinking auto. Baseline จากข้อความจริงที่ผู้ใช้ทดลองใน v0.47.5; candidate จาก SessionGroup ทดสอบแยก ข้อมูลสังเคราะห์เท่านั้น ไม่ใช้ประวัติหรือ Profile ผู้ใช้จริง. Candidate ใช้โมเดลที่โหลด RAM อยู่แล้วและมีบริบทตั้งต้นต่างจาก baseline; ไม่ใช่ A/B ที่ควบคุมครบ จึงไม่อ้างเวลาเทียบเท่าในทุกกรณี.

| ค่า Runtime ที่วัดได้ | v0.47.5 (ผู้ใช้จริง) | Candidate v0.47.6 (แยกทดสอบ) |
| --- | ---: | ---: |
| รอบ Understanding Analysis | 38.711 s | 27.245 s |
| รอบตอบจริง | 150.608 s | 33.382 s |
| Input รอบตอบจริง | 7,528 tokens | 1,041 tokens |
| Output รอบตอบจริง | 111 tokens | 173 tokens |
| Prompt evaluation ของรอบตอบจริง | 136.180 s | 14.788 s |
| Tool schema count | 30 | 1 (ตัวขอโหลด metadata) |
| Tool definitions UTF-8 bytes (Core payload) | 17,150 | 349 |
| รอบ Consolidation | 17.411 s | 19.554 s |
| จำนวน model generations | 3 | 3 |
| เวลารวมของ Core | 208.078 s | 82.751 s |
| เวลาจนเห็น Thinking แรก | ~174.9 s (ประมาณ, ไม่ได้วัด token แรกโดยตรง) | 43.900 s (วัดจาก client SSE) |

Input รอบตอบจริงลดประมาณ 86.2% ในตัวอย่างนี้. จำนวนรอบ Analysis/Consolidation ไม่ลด และไม่เปิดเผย Thinking ที่ Provider ไม่ได้ส่งมา. Model ตอบโดยไม่ขอโหลดชุดเต็มจริง มีเพียง schema nori_load_tools (metadata-only) ที่มองเห็น. ไม่มี tool effect ในรอบสนทนานี้.

## R0 และการแก้ไขระหว่างทดสอบ
- Candidate แรก (isolated warm model): Analysis เลือก deferred แต่เส้นทาง answer-first เดิมทำให้เกิด 2 รอบตอบจริงที่ส่ง 23 schemas, ใช้รวม 207.845 s; ไม่ถือว่าผ่านเป้าหมาย. สืบจากตัวเลขจริงและสร้าง RED regression ที่เลียนแบบ deferred + inferred answerFirst; แก้ไม่ให้ flag ที่โมเดลอนุมานบังคับโหลดเต็มหรือเผยแพร่ milestone ซ้ำสำหรับการสนทนา. การขอ answer-first โดยผู้ใช้ชัดเจนและงานที่ต้องอาศัยหลักฐานยังได้รับการรักษา.
- Candidate หลังแก้: actual Ollama completed, route deferred / conversation, 1 รอบตอบจริง, 1 schema และ output ตามภาษาไทย. ข้อมูลเวลาจาก Provider และเวลาที่ Core วัดแยกกัน ไม่ใช้การเรียกโมเดลเพิ่มเติมเพื่อวัด.
- การทดสอบ Core/HTTP แบบกำหนดผล Model ทดสอบการขอโหลดเต็มทันที, คำสั่งผสมไม่ได้ dispatch ก่อนอ่าน schema, ผู้ใช้ป้อนงานใหม่ระหว่างรอบ, คำขอตรวจสอบจริง, ตัวเลือกปิดเครื่องมือและ fallback เมื่อ Analysis ไม่ระบุ field. ชุดทดสอบ Browser แยก Thinking แต่ละรอบและ phase Analysis/Consolidation จริงใน UI และโหลดซ้ำ.

ขอบเขต: ทดสอบคำทักทายจริง ไม่ใช่ benchmark ทำโปรเจกต์ขนาดใหญ่หรือการพิสูจน์ว่า Provider ทุกตัวเร็วขึ้นเท่ากัน. ไม่เปลี่ยน baseline v0.47.5.
