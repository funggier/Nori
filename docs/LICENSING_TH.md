# สิทธิ์การใช้งาน Nori — Apache-2.0 และส่วนประกอบ

อัปเดต: 1 ธันวาคม 2026

## License หลัก

**Nori Core, Agent Runtime, Browser Web UI และโค้ด/เอกสาร Nori ที่ผู้พัฒนาเป็นเจ้าของ ใช้ Apache License 2.0**

- ไฟล์ License ฉบับเต็มของ Apache Software Foundation: `LICENSE`
- ประกาศเจ้าของผลงาน: `NOTICE` — Copyright 2026 funggier
- รายละเอียดส่วนประกอบ: `THIRD_PARTY_LICENSES.md`
- ข้อมูล Libraries ที่ติดมากับโปรแกรมจริง: `docs/DEPENDENCY_LICENSES.md`

Apache-2.0 อนุญาตให้ใช้งาน ดัดแปลง และแจกจ่าย รวมถึงเชิงพาณิชย์ตามเงื่อนไขของ License ไม่ได้บังคับให้ผู้ดัดแปลงเปิดเผยซอร์สของงานใหม่ทั้งหมด

## สิทธิ์เดิมของ Plugins ยังอยู่

| Plugin | โค้ดต้นทาง | License |
|---|---|---|
| Local Computer | LConnect | MIT เดิม |
| Creative Apps | VGate | MIT เดิม |
| OngoingUnderstanding | OngoingUnderstanding | MIT เดิม |
| ThinkingCNX, ThinkingAR, ThinkingEVO, MakePortableProgram, MakeModularProgram | เนื้อหาของเจ้าของโครงการ Nori | Apache-2.0 สำหรับเนื้อหาที่เจ้าของมีสิทธิ์อนุญาต |

แม้ LConnect, VGate และ OngoingUnderstanding จะเป็นงานของผู้พัฒนาคนเดียวกัน แต่ส่วนที่เคยเผยแพร่เป็น MIT ยังคงรักษาข้อความ License และ Copyright เดิม **ไม่ถือว่า Apache-2.0 ของ Nori ไปยกเลิก MIT เดิม**

## Dependencies ภายนอก

Portable ZIP มี Node.js Runtime และไลบรารี npm ต่าง ๆ ซึ่งยังมีเจ้าของและ License ของตนเอง:

- Node.js v24.18.0: `third_party/nodejs/LICENSE` (คัดจากต้นฉบับตรงรุ่น) และใน ZIP อยู่ที่ `Runtime/LICENSE-Node.js.txt`
- **Web Access** ใช้ Mozilla Readability, jsdom, Playwright Core และเมื่อเลือกติดตั้ง Browser จะมี Chromium/Chrome for Testing และ FFmpeg ภายใต้เงื่อนไขสิทธิ์ของต้นทาง ไม่ได้เปลี่ยนเป็น Apache-2.0 เพราะรวมใน Nori
- npm Dependencies: ดู `docs/DEPENDENCY_LICENSES.md` ซึ่งตรวจจาก Modules ที่ติดตั้งจริง ไม่ใช่เพียงชื่อใน package-lock
- ยังต้องปฏิบัติตาม License ของโปรแกรมที่เชื่อมต่อ เช่น Unity, Blender, Godot และ Model/Service ภายนอก

## ขั้นตอนเมื่อทำ Release

1. ตรวจไฟล์ `LICENSE`, `NOTICE`, `THIRD_PARTY_LICENSES.md` และ `docs/DEPENDENCY_LICENSES.md` ให้ครบ
2. สร้าง Portable ZIP โดยรวมเอกสารสิทธิ์ไว้ที่ระดับบนสุดด้วย
3. เก็บ MIT License ของ Plugin ทั้งสาม และ Original npm License Files
4. หากเปลี่ยน Runtime Node.js ต้องปรับไฟล์ License ให้ตรงกับเวอร์ชันจริง
5. ห้ามรวม `Data/` หรือ Credential ของผู้ใช้ใน Release

**หมายเหตุ:** สิทธิ์ในต้นฉบับที่ไม่ใช่งานของผู้พัฒนาไม่ได้กลายเป็นของ Nori เพียงเพราะคัดลอกเข้ามา และชื่อ License ของแต่ละ Dependency ยังคงอ้างอิงจากต้นฉบับจริง
