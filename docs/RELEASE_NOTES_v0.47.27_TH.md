# Nori v0.47.27 — NoteScript Play

เพิ่มโหมดเปียโน NoteScript และเครื่องมือสำหรับโน้ตต้นฉบับกับเสียง WAV โดยไม่ต้องโหลดโมเดลเพิ่ม

NoteScript เป็นระบบโน้ตดนตรี Markdown แบบ deterministic ไม่ใช้โมเดล AI ในการเล่นเสียง Nori นำส่วน Play ของ NoteScript v0.4.3 มาใช้ พร้อมเปียโนเดิม การตั้งเสียง Velocity, Sustain, Resonance, Hotkeys, การเลือก SoundPiano / SoundPad / instrument และตัวเล่นโน้ต .md (เล่น/หยุด/เลื่อน/วน/ปรับเสียงและ pan)

- เปิด NoteScript ที่ sidebar ในแท็บใหม่เพื่อให้หน้าแชททำงานต่อไปได้
- เลือกไฟล์ .md เพื่อเปิดฟัง ระบบเก็บสำเนาใน Data/NoteScript/projects ไม่เขียนทับไฟล์เดิม ให้เปลี่ยนชื่อหากมีชื่อซ้ำ
- CreativeApps Tools: status, catalog, validate, create, render สร้างโน้ตต้นฉบับและ WAV โดยระบบเรนเดอร์เดิมกับชื่อไฟล์ใหม่เท่านั้น
- Core เสียง 18 pitched packs และ 5 SoundPad sets สร้างจากเครื่องมือเดิมเมื่อใช้งานครั้งแรกโดยไม่ดาวน์โหลดหรือโหลดโมเดล สภาพแวดล้อมผู้ใช้จริงแยกไว้ใน Data/NoteScript; เพิ่ม sound/instrument add-ons ที่มีสิทธิ์ได้เอง
- ไฟล์บันทึกเสียง guitar ที่มีสิทธิ์แจกจ่ายเฉพาะกับ NoteScript ไม่ได้รวมไว้ใน Nori; ใช้เฉพาะเสียงจาก generator เดิมที่เป็น MIT และแพ็กที่ผู้ใช้นำมาเอง
- ระบบเดิมมี preview แบบบัฟเฟอร์ จำกัดไฟล์นำเข้า 2 MiB / เพลง 20 นาที / 100,000 events เพื่อหลีกเลี่ยงการใช้หน่วยความจำผิดปกติ; ไม่ได้จำกัดการนำไปทำงานใน NoteScript ตัวเต็ม
- ที่มา: funggier/NoteScript v0.4.3 commit 578188e51a9c80d60971f565c8ca1fd32e9a705f; retained MIT LICENSE in src/core/notescript/vendor. Only generator root adaptation and Nori UI route wrapper; original repository not modified.
