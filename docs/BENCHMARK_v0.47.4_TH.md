# Nori v0.47.4 — Benchmark Context Efficiency (ภาษาไทย)

วันที่ 27 ธันวาคม 2026, ทดสอบแบบจำกัดเวลาบน Windows 10 x64, Intel Core Ultra 5 245K (CPU inference), RAM ประมาณ 32 GiB, Ollama Native, Qwen3.5:4b Main และ Qwen3.5:2b Subagent, Context 8,192 tokens, think off, Group parallel, maxTokens ของ Main 600, Core Understanding lifecycle ค่าเริ่มต้น, LocalComputer enabled/allow. ใช้ prompt เดิมทั้งหมด, ไม่มี mock และไม่มีการลงมือทำโจทย์แทนโมเดล

## วิธีการและขอบเขต

- Baseline: [รายงาน v0.47.3 จาก ZIP รุ่นเผยแพร่จริง](https://github.com/funggier/Nori/releases/download/v0.47.3/Nori-v0.47.3-Benchmark-TH.md), commit `e2ed8523adf4d2b12aff6e96658ceddd8af5f9fa`, ZIP SHA-256 `cd142840bbd902618d1142cb4badbcae03e7974bf1befeb256e584c240e75cc0`.
- Candidate 1 และ 2: แตก ZIP baseline ที่ตรวจ SHA-256 แล้วเป็นคนละ installation ชั่วคราว ใช้ runtime เดิมและ overlay เฉพาะ 4 ไฟล์ Core ที่แก้ไข โดยยืนยัน SHA-256 ของไฟล์ปลายทางตรงกับ source. Data แยกสดใหม่, Chat HTTP loopback ของ Core จริง, ไม่มีประวัติสนทนา/ไฟล์แนบก่อนเริ่ม.
- ก่อนทุกช่วงทดสอบ ทั้งสองโมเดล resident CPU 8K context. ไม่ได้ควบคุมความร้อนหรือ cache อย่างเข้มงวด จึงไม่ใช่การวัดทางสถิติ. ใช้ provider-reported tokens และ timing โดยตรง; JSON UTF-8 bytes ที่ Core วัดไม่ใช่ token count.
- จำกัดเฉพาะการทดลองด้วย harness ภายนอก 300 วินาทีต่อครั้ง ไม่ใช่เพดานเวลาใน Nori Core หรือข้อจำกัดการใช้งานจริง; harness สั่งหยุดเฉพาะงานทดสอบ และไม่สั่งงาน runtime เดิมของผู้ใช้. Candidate 1 เกิดข้อบกพร่องเรื่อง Main สร้าง Child แต่ไม่ได้เริ่มงาน จึงแก้และทดสอบซ้ำ 1 ครั้ง.
- Candidate 2 เป็น **source behavior ที่แก้ล่าสุดก่อนบรรจุ ZIP v0.47.4** ไม่ใช่ ZIP v0.47.4 ที่เผยแพร่แล้วในเวลาทดสอบ. การตรวจ ZIP และ Stop-Nori เป็น acceptance gate แยกต่างหาก.

## โจทย์ที่ส่งจริงทุกครั้ง

> ทดสอบงานสั้นใน Workspace ของ SessionGroup นี้เท่านั้น ไม่ใช้งานอินเทอร์เน็ตหรือไฟล์นอก Workspace: สร้าง Subagent ชื่อ Glossary data ใช้ qwen3.5:2b มอบหมายให้เขียน Data/terms.json (scope group) เป็น JSON array ของ object {term,meaning} สำหรับ Class, Struct, ScriptableObject โดย meaning เป็นภาษาไทยสั้น ๆ แล้วรายงานกลับ จากนั้น Main อ่านไฟล์จริง สร้าง Scripts/glossary.cjs (scope group) เป็น Node script อ่าน Data/terms.json และสร้าง Outputs/glossary.html แบบ standalone ธีมมืด มีศัพท์และความหมายครบ 3 รายการ สั่ง workspace_run_script runtime node scope group และตรวจสถานะ process ว่า exit_code=0 แล้วอ่านไฟล์ HTML ตรวจสอบและ workspace_publish_file ผลลัพธ์เข้า Group Files ถ้าทำไม่ทันหรือเครื่องมือผิดพลาดให้รายงานจริง ห้ามทำงานแทน Subagent ในขั้นข้อมูล ใช้เครื่องมือจริง ไม่ตอบเป็นโค้ดในแชทอย่างเดียว

## ผลที่ตรวจได้

| ค่าวัดครั้งแรก (Main execution round 1) | v0.47.3 baseline | Candidate 1 | Candidate 2 |
|---|---:|---:|---:|
| Prompt tokens | 7,962 | 4,763 | 4,792 |
| Completion tokens | 219 | 62 | 59 |
| Provider prompt evaluation | 103.536 s | 51.164 s | 50.708 s |
| Provider generation | 18.418 s | 4.798 s | 4.225 s |
| Core round latency | 122.115 s | 56.039 s | 55.034 s |
| JSON UTF-8 messages bytes | 21,558 | 9,086 | 8,618 |
| JSON UTF-8 tool schema bytes | 17,566 | 12,557 | 12,557 |
| Native tool definitions | 31 | 31 | 31 |
| ระยะเวลาทดสอบรวม | 198.2 s | 148.2 s | 301.3 s (รวมยุติงาน) |
| สถานะ | paused/context_pressure | Chat complete แต่โจทย์ partial | cancelled จากเพดานเวลาทดสอบ |

Candidate 2 ลด prompt tokens จากฐานประมาณ **39.8%** และ prompt evaluation time ประมาณ **51.0%**. Candidate 1 ลด prompt tokens ประมาณ **40.2%**. จำนวนชื่อเครื่องมือและโครงสร้างพารามิเตอร์ยังครบ ไม่มีการเพิ่ม context allocation หรือปรับรุ่นโมเดลเพื่อให้ตัวเลขดูดี.

### Milestones ที่ตรวจสอบจริง (นับตั้งแต่เริ่ม Chat)

| เหตุการณ์ | Baseline | Candidate 1 | Candidate 2 |
|---|---|---|---|
| Main ผ่าน pre-action Understanding | ผ่าน | ผ่าน | ผ่าน |
| สร้าง Qwen 2B Subagent | ไม่เกิด | 81.2 s, idle | 112.6 s |
| เรียก start assignment และมี Chat ticket admitted | ไม่เกิด | ไม่เกิด | 189.8 s |
| Main wait child result | ไม่เกิด | ไม่เกิด | 233.1 s |
| Child มี user assignment และ native model generation | ไม่เกิด | ไม่มีข้อความ | มี assignment, analysis สำเร็จ และเริ่ม execution round |
| terms.json, glossary.cjs, glossary.html, run receipt, published artifact | ไม่พบ | ไม่พบ | ไม่พบ |
| ยุติ isolated runtime | ปิดสำเร็จ | ปิดสำเร็จ | ปิดสำเร็จ (เพดานการทดสอบ 300 s; process/listener เหลือ 0) |

Candidate 1: Main รายงานว่าจะรอ Child แต่ Core ไม่ได้มี assignment ticket; สถานะ Chat completed **ไม่เท่ากับ** งานตามโจทย์เสร็จ. เพิ่มข้อความผลลัพธ์ assignmentAdmitted=false และการทบทวนหนึ่งครั้งในกรณีที่สร้าง Child แล้วยังไม่มี admission โดยให้โมเดลพิจารณาเป้าหมายเอง ไม่สั่งงานแทนโมเดล และผู้ใช้ยังสร้าง Child แบบไม่เริ่มงานได้.

Candidate 2: Main สร้าง Child, ส่งงานจนเกิด ticket และรอผลได้จริง. เมื่อถึงเพดานเวลา ทั้งสอง Chat ถูกยกเลิก; Child native execution รอบแรกถูกยกเลิกก่อน provider ส่ง usage report จึง **ไม่ตีความ 0 เป็น token count จริง**. ไม่มีการเรียก Workspace เพื่อสร้างไฟล์ที่ตรวจสอบได้. การมอบหมายของ Main ยังไม่ได้ระบุ scope group ซ้ำในข้อความที่ส่ง Child และความหมายตัวอย่างบางส่วนไม่ใช่นิยาม C# ที่ตรวจสอบแล้ว. ต้องตรวจทั้งความครบของเงื่อนไขและเนื้อหาจริงก่อนนับการสร้างผลลัพธ์ว่าสำเร็จ.

### Candidate 2: Runtime Truth เพิ่มเติม

| Main execution round | Prompt tokens | Completion tokens | Prompt evaluation (s) |
|---|---:|---:|---:|
| 1 | 4,792 | 59 | 50.708 |
| 2 | 5,476 | 57 | 23.741 |
| 3 | 5,771 | 238 | 19.968 |
| 4 | 6,034 | 163 | 24.020 |
| 5 | 6,329 | 177 | 28.740 |

Main analysis 23.455 s (1,568/217 tokens), Child analysis 68.055 s Core elapsed รวมการรอทรัพยากร (provider total 25.052 s, 1,531/299 tokens), Child agent round แรกเริ่มและถูกยกเลิกที่ขีดจำกัด ไม่มีรายงาน token จาก provider. เวลาของ phases ขนานกันได้จึงไม่ควรบวกเป็น wall time. Main ใช้ 5 execution rounds ที่มี provider usage ยืนยันแล้ว; round 6 ถูกยกเลิกโดยไม่มี usage report. ไม่มีการทดสอบ rollover จริงจากการรันนี้; unit/HTTP tests แยกตรวจความต่อเนื่องและ guard ของ Core.

## ยืนยัน source ที่ทดสอบ

SHA-256 ของ 4 ไฟล์ runtime ใน Candidate 2 (bytes ตรงกับ source ก่อน packaging):

| File | SHA-256 |
|---|---|
| src/server.js | `6e416e1af2481c5c4c2dd914105b9e0f5087194e26b6564d0ecc052960aefb28` |
| src/core/agent.js | `5d4e7834b6aedfabe12608654496b35c5af3724031bb66d56d3c3d4f16eb05f4` |
| src/core/understanding/continuation.js | `150957f8c1ddc7e7dd07589cfff4709ab500056eb0b92cd8ac284ec2712e3e19` |
| src/core/compact-agent-context.js | `19fab148636612e13d46589b90f730f24ee86e06064b727d5c3b2f17661c1559` |

Candidate 1 ใช้ server SHA `0d19f8b0030f1d3ad505fb4585391af5930f9b3d90b8663ec20a69f475a05be7` และ agent SHA `ca6953ed353ebe7c7e3845751b8e7076b5fad3deff6b4fa19edaa63e9f92e90f`; อีก 2 ไฟล์ตรงกับ Candidate 2.

## บทสรุปและแนวทางต่อไป

**Context efficiency ผ่านในค่าวัดที่ตั้งใจศึกษา**: โมเดลมี headroom เพิ่มขึ้นจาก 230 tokens ใน baseline เป็น 3,400 tokens ก่อน output ของ Candidate 2 และสามารถเริ่ม orchestration ที่ baseline ไม่สามารถทำได้. **งานสร้าง glossary HTML ยังไม่ผ่านแบบ end-to-end**. ไม่ควรเรียกผลสองครั้งนี้ว่า parallel throughput benchmark หรือข้อพิสูจน์สมบูรณ์ของความสามารถ 2B/4B. คอขวดถัดไปคือจำนวนรอบก่อน dispatch, latency และ resource scheduling ของ Main/Child บน CPU, การส่งมอบข้อกำหนดให้ครบ, ผลจริงของเครื่องมือ และการ verify. ให้เปรียบเทียบกับ prompt เดิมในการทดสอบแบบเลือกเฉพาะบาง release ไม่จำเป็นต้องทดสอบหนักทุก release.
