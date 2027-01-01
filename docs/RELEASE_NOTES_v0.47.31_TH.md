# Nori v0.47.31 — Native ONNX Dictation

วันที่ 1 มกราคม 2027

## สิ่งที่เพิ่ม
- รองรับ LocalONNX แบบถอดเสียงเมื่อพูดจบ (whole-utterance dictation): VISAI OpenSpeech Flash CTC, Pathumma FastConformer RNN-T และ Typhoon ASR offline transducer export.
- ใช้ graph, tokenizer และ filterbank แบบ data-only ที่ตรวจ schema/hash; ทำงานโดย CPU native ONNX Runtime ไม่ต้องติดตั้ง Python Worker สำหรับโมเดลเหล่านี้.
- ใช้ระบบติดตั้ง/ถอนการติดตั้ง, keep-loaded, unload, portable Data และ worker lifecycle เดิม. แยกความสามารถ dictation ออกจาก Live Voice streaming อย่างชัดเจน; ไม่มีการอ้างว่า Typhoon offline export เป็น streaming.
- ทดสอบเสียงภาษาไทยจริง 2.05 วินาทีใน path Windows ยาวกว่า 260 ตัวอักษร: Pathumma และ Typhoon ถอดได้ “นี่เป็นการทดสอบเสียงภาษาไทย”; VISAI “และนี่เป็นการทดสอบเสียงภาษาไทย”. ทดสอบ inference ซ้ำบน worker เดิม, unload และ uninstall ผ่านทั้งสาม.

## ModelLists และสิทธิ์การใช้งาน
โมเดลแยกออกจาก Nori และไม่มีน้ำหนักโมเดลใหม่ในไฟล์โปรแกรม. ดู [ModelLists](https://github.com/funggier/ModelLists) สำหรับแพ็กเกจที่เผยแพร่ได้และ source builder ที่ต้องได้ไฟล์ต้นทางด้วยตนเอง. ใช้ตามเงื่อนไข upstream model และ dependency; แต่ละโมเดลมี Release แยก.

## ความเข้ากันได้
Windows x64 portable; Data เดิมควรสำรองหลัง Stop-Nori ก่อนย้ายไปยังโฟลเดอร์รุ่นใหม่. ไม่แก้ไขการติดตั้งเดิมของผู้ใช้.
