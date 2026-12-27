# NoriWorking: แผงสองช่องและการเปิดดูระหว่างงาน

- ผู้ใช้ให้ภาพหน้าจอ: SessionGroups | Chat | NoriWorking | NoriCortex; สองปุ่มบนขวา, สองแผงเต็มความสูงและปรับขนาดได้อิสระ; ปุ่ม × ที่หัวแผงเท่านั้น (ไม่ซ้ำปุ่มปิดด้านล่าง). คงปุ่ม Save และการยืนยันที่มีผลจริง.
- ใช้ DOM และ activity stream เดิม ไม่ทำระบบงานหรือข้อมูลซ้ำ. NoriWorking เป็นแผงพี่น้องของ Chat ก่อน NoriCortex. ปิด/เปิดแยกกัน; Activity shortcut เปิดแผงงานโดยไม่ปิด Cortex บนจอกว้าง. ขนาดจำแยกกัน; จอแคบแสดงแผงเดียวหรือสลับเพื่อให้ Chat ใช้ได้. Dark theme เดิม.
- งานของ Nori Core ไม่ผูกกับการเลือกหน้า. ผู้ใช้เปิด SessionGroup, Session, Settings, Files, Cortex และเมนูต่างๆ ขณะโมเดลทำงานได้; ไม่หยุด/ส่งซ้ำ, ไม่สลับเป้าหมาย Stop/approval, เมื่อกลับมาอ่านจาก ticket จริง. สำหรับ legacy group คงข้อจำกัดการเริ่มรันพร้อมกันเดิม แต่ไม่ห้ามการอ่าน. ก่อนส่งข้อความ/ไฟล์ได้รับการยอมรับจาก Core ต้องป้องกันการทิ้ง request; ตรวจ ticket จริงถ้า SSE start ยังไม่ออก.
- ทางเลือกที่เลือก: แยก view โดยรักษา Core และ API เดิม; ไม่ทำ modal สองอัน (จะแย่ง focus) และไม่สร้าง activity log ใหม่. ทดสอบทั้ง desktop 2048, responsive, keyboard/pointer, reload, session isolation และ actual browser legacy/scoped.
- ไม่เปลี่ยน release v0.47.6 หรือ runtime ผู้ใช้.

## เพิ่มเติมที่ผู้ใช้ยืนยัน
- Same Provider+Model รับงานเข้าคิวได้ ไม่เริ่ม generation พร้อมกัน; ต่างโมเดล/Provider ใช้ช่องทรัพยากรที่ว่าง. คง Single และ group policy เดิม.
- รวมรายละเอียด Model/Auxiliary metrics เข้า phase cards; ด้านล่างคง Nori · โมเดล · เวลารวม. ผู้ใช้อนุมัติออก release v0.47.7.
