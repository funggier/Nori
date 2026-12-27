# NoriComputer — Group Live Browser

## เป้าหมาย
NoriComputer ใช้ Chromium/Playwright ของ WebAccess **ตัวเดิมใน SessionGroup** ผู้ใช้เปิดหน้าต่าง Inspector เห็นภาพ browser จริงเมื่อ Agent ทำงาน และกด Take control / Return control เพื่อรับช่วง tab เดียวกันได้ โดยไม่สร้าง browser หรือ provider แยก ไม่หยุด Chat, ไม่หยุด Core เมื่อปิดหน้าเว็บ ผู้ใช้ต้องทราบว่าใครควบคุมอยู่จริง

## ทางเลือก
- แยก browser ของคนกับ Agent: ทำง่ายแต่สูญเสียสถานะ/หน้า/การ login จึงไม่ตรงเจตนา
- เปิด remote CDP/desktop: เพิ่ม exposure, protocol และวงจร Stop เกินความจำเป็น รุ่นนี้ไม่ใช้
- ใช้ browser เดิมและเพิ่ม Core-owned control lease: เลือกแนวทางนี้ รักษา Group profile, WebAccess broker, network guard และ native/MCP path เดิม

## สัญญาและวงจร
- Controller กลางต่อ Group, epoch เพิ่มเมื่อเปลี่ยนเจ้าของ; states agent, taking-over, human, returning, closing. ทุก browser mutation/read ของ Agent ผ่าน queue เดียวกับ operator; ticket ผูก epoch ที่ prepare และตรวจใหม่ก่อน dispatch. Takeover รอการทำงานที่ dispatch แล้วจบ, ไม่ replay งานที่ค้าง; บล็อก snapshot ของ model ขณะ human ควบคุม. Return คืนสิทธิ์หลัง action ที่ dispatch แล้วจบ.
- Operator route ภายใต้ existing authenticated Nori API และ WebAccess Group plugin enabled; ตรวจ cross-site ทั้งภาพและ mutation. ไม่มี public CDP, remote desktop, screenshot tool สำหรับ model หรือการขยายสิทธิ์ network. LAN HTTP ที่ตั้งค่าอยู่เดิมไม่ encrypted: UI แจ้งให้ใช้เฉพาะ trusted LAN และไม่ส่งรหัสผ่านผ่าน LAN HTTP.
- Frame เป็น JPEG จาก tab เดิม, bounded viewport 1280x800 และไม่ persist/cache/log; poll เฉพาะ Inspector visible. Frame ระบุ epoch/revision ที่ถ่ายจริง และ pointer action จะถูกปฏิเสธเมื่อภาพไม่ตรง revision ล่าสุดของ browser action. Human มองภาพและ click/scroll/type/key/navigate ที่ผ่าน schema; model ไม่เห็น private screenshot หรือ text input ระหว่าง takeover. Lease token สุ่ม เฉพาะ operator client; explicit takeover ใหม่ invalidate token เดิม. ปิด Inspector ไม่ปิด browser/คืนสิทธิ์อัตโนมัติ; เปิดใหม่ resume lease จาก sessionStorage หรือ explicit takeover ใหม่.
- Group profile เก็บอยู่ path เดิม และ browser process อยู่ภายใต้ Core lifecycle เดิม. Human close ต้องมี lease; Group delete/Core shutdown force close เสมอ; ไม่เปิด browser ซ้ำ ไม่เปิด VM. Core status มาจาก browser จริงเมื่อสามารถตรวจได้.
- รักษา public HTTP(S) DNS/egress guard, popup/dialog/download policy เดิม. ไม่ขยายเป็น RemoteComputer หรือ arbitrary local network access ในรุ่นนี้. ความเป็นเจ้าของแบบ exclusive ครอบคลุม action ที่ส่งผ่าน Nori Core; ในกรณีผู้ใช้ตั้ง browser เป็น headful และไปควบคุมหน้าต่างโดยตรงนอก Nori ย่อมไม่อยู่ภายใต้ lease นี้ จึงแนะนำ default headless.

## ตรวจรับ
Core tests พิสูจน์ serialized actions, takeover รอ dispatch, stale epoch ไม่ replay, lease scope, close และ privacy. HTTP API auth/cross-site/Group scope. UI smoke ใช้ route จริงและภาพจริงจาก mock browser fixture (ไม่อ้างว่าเป็น Chromium); live bundled Chromium test ใช้ public example page, shared tab actual screenshot และ takeover/return, private URL ถูกบล็อก, Stop releases process. Source tests, portable package relocation, GitHub CI และ exact release parity.
