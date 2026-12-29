# Nori v0.47.16 - Unity Editor Readiness

**30 ธันวาคม 2026 · Windows x64 Portable**

## เป้าหมาย
ระหว่างสร้าง Mell Isles พบว่าเมื่อแก้ C# ในเครื่อง Unity บางครั้ง Editor ยังไม่ import / compile จนผู้ใช้ต้องคลิกหน้าต่างและกด Ctrl+R. การดู timestamp อย่างเดียวหรือสั่งกดปุ่ม Windows ไม่เพียงพอ จึงเพิ่มเครื่องมือที่สั่งผ่าน Unity Editor API และตรวจผลจริง โดยไม่จำเป็นต้องเลื่อนเมาส์ของผู้ใช้

## เครื่องมือ CreativeApps
- `creative_unity_editor_install_bridge`: ติดตั้ง source Editor-only ที่จำกัดความสามารถไว้เฉพาะ refresh/compile ใน Assets/Editor ของ Unity project ที่ระบุ. ไม่เปิดโปรแกรมหรือ network listener; ไม่เขียนทับไฟล์ที่ไม่ตรงกับต้นฉบับของ Nori. Unity ต้อง import bridge หนึ่งครั้งก่อน (ถ้า Editor ปิดหรือไม่ auto-refresh อาจต้องเปิด/Refresh ครั้งแรก)
- `creative_unity_editor_status`: อ่าน heartbeat ของ Editor, exact project, สถานะ idle/playing/compiling/offline และ receipt ของ requestId. ไม่มีการเรียกโมเดล. การแสดง idle ไม่ใช่หลักฐานว่าการ compile ที่ต้องการสำเร็จ
- `creative_unity_editor_refresh`: ส่งคำขอไปยัง Editor instance ที่ตรงกัน ผ่าน Library/NoriEditorBridge, ใช้ AssetDatabase.Refresh และ CompilationPipeline.RequestScriptCompilation. คืน requestId ทันทีว่า admitted/requested ไม่ใช่ผลเสร็จ. ตรวจด้วย status และ requestId เดิมจน ready / compile_error / interrupted. `canBuild` เป็น true เมื่อ receipt ของงานที่ระบุยืนยัน domain reload จริงและ Editor ยัง live/idle; refresh-only ไม่อ้างว่า code compile ผ่านถ้าไม่มีหลักฐาน reload. ไม่มีการสั่ง Build อัตโนมัติ
- แยก typed Runtime Truth: คำขอที่ยังทำงานอยู่, precondition rejection ไม่เกิด mutation, compiler error ที่อ่านได้จริง. ไม่มีการ replay request เมื่อ Editor instance เปลี่ยนหรือ domain reload สูญเสีย receipt; ไม่บังคับตัด Editor หรือหยุดโปรแกรมภายนอก
- ใช้สิทธิ CreativeApps Ask/Allow ตาม SessionGroup เดิม ไม่เปิด network หรือ run arbitrary code, validate absolute project path และ reject linked bridge directory ที่ออกนอกโครงการ. Broker metadata ไม่พึ่ง VGate gateway ที่ยังไม่ได้เชื่อมต่อสำหรับเครื่องมือชุดนี้

## ผลทดลองจริง (Unity 6.6)
- ทดลองบน Unity Editor เดิมของ Mell Isles ที่เปิดอยู่: สร้างไฟล์ C# Editor-only ทดสอบ, สั่ง refresh, พบ receipt ready + domainReloadObserved=true และ Assembly-CSharp-Editor.dll ใหม่; ลบไฟล์ทดสอบแล้ว compile/reload สำเร็จอีกครั้ง โดยไม่กด Ctrl+R.
- ทดสอบไฟล์ชั่วคราวที่มี compiler error CS1525: receipt compile_error ระบุไฟล์/บรรทัด และ canBuild=false; ลบเฉพาะไฟล์ทดสอบแล้วสั่ง refresh ซ้ำได้ ready, domainReloadObserved=true, canBuild=true. ไม่กระทบตัวเกมตัว Build ที่ส่งแล้ว.
- Regression อัตโนมัติ: install/status, pending request, non-overwrite, stale heartbeat, error receipt, typed outcome และ linked directory scope. ตรวจ full source, UI, Portable, relocation/shutdown และ exact CI ก่อน publish.

## ข้อจำกัด
Bridge ต้องถูก import หนึ่งครั้งก่อนเริ่มควบคุม Editor ที่เปิดอยู่. ไม่ใช้แทน Unity MCP ทั่วไป (เช่น scene editing), ไม่ใช่ Build automation เอง และไม่ควบคุมการเปิดโปรแกรม Unity. เมื่อ Editor ยังอยู่ระหว่าง compile หรือมี request ค้าง ให้รอผลเดิม ไม่ส่งคำขอซ้ำ. ต้องตรวจ receipt ล่าสุดก่อนเริ่ม Build.
