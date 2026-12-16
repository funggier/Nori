# Nori v0.39.0 — Local Computer และการค้นเครื่องมือ

- ค้นเครื่องมือผ่าน LocalComputer, CreativeApps, WebAccess, SearXNG และ EpiWeave ได้โดยตรงด้วยชื่อปลั๊กอินและคำค้น การอ่าน `skill.md` เป็นทางเลือก ส่วนสิทธิ์การเรียกใช้งานยังเป็นไปตาม SessionGroup
- การค้น LocalComputer ครั้งแรกให้รายการเครื่องมือจาก MCP จริงและ schema สำหรับเครื่องมือที่ตรงคำค้น เมื่อ Nori เปิดรอบ context ใหม่ใน Session เดิม จะยังเห็นแค็ตตาล็อกที่อ่านในงานนั้น
- เพิ่ม `copy_path` และ `delete_path` สำหรับไฟล์และโฟลเดอร์ คัดลอกไม่เขียนทับปลายทาง การลบเป็นการลบถาวร ระบุ `recursive: true` เมื่อต้องการคัดลอกโฟลเดอร์หรือลบโฟลเดอร์พร้อมข้อมูลภายใน
- เพิ่ม `desktop_state` และ `mouse_drag` บน Windows ใช้พิกัด virtual desktop ร่วมกับ HWND/PID ที่ตรวจจาก `list_windows` หรือ `get_window` การพิมพ์ Unicode ตรวจหน้าต่างเบื้องหน้าระหว่างส่ง และการลากพยายามปล่อยปุ่มเมื่อเกิดข้อผิดพลาด
- เพิ่ม `package_inspect` สำหรับอ่านรายการ dependencies, ชื่อ scripts และ lockfiles จาก Node package และดูรายการไฟล์ใน ZIP/TAR เครื่องมือตรวจเครื่อง เช่น `system_info`, `cpu_info`, `memory_info`, `disk_info`, `storage_health` และเครื่องมือตรวจเครือข่าย เช่น `network_interfaces`, `dns_lookup`, `port_test`, `port_owner` และ `tcp_connections` ค้นได้จากแค็ตตาล็อกเดียวกัน

## ตั้งค่า SSH สำหรับ Linux หรือ Unix

1. ตรวจว่าเครื่องปลายทางเปิด SSH และบัญชีปลายทางอนุญาตให้ใช้กุญแจของคุณ
2. คัดลอก `Config/LocalComputer.SSH.example.json` เป็น `Data/LocalComputerSSH/targets.json` แล้วแก้ ID, host, port และ user แต่ละเครื่อง
3. วางกุญแจ SSH และไฟล์ `known_hosts` ของเครื่องที่ตรวจ fingerprint แล้วใน `Data/LocalComputerSSH` หรือระบุพาธของไฟล์ พาธสัมพัทธ์อ้างอิงจากโฟลเดอร์ของ `targets.json`
4. สั่งในแชท เช่น “ตรวจระบบเครื่อง linux-workstation ผ่าน SSH” Nori ใช้ `ssh_list_targets`, `ssh_run` และ `ssh_transfer_file` ตามงาน คำสั่งใช้ POSIX shell ของเครื่องปลายทางและคืน exit code เครื่องโฮสต์ Nori ต้องมี OpenSSH client

SSH ทำงานผ่านคำสั่งกับไฟล์ การควบคุมหน้าต่าง เมาส์ และคีย์บอร์ดเป็นของเดสก์ท็อป Windows ที่รัน Nori การรับส่งไฟล์ไม่เขียนทับปลายทางและต้องให้โฟลเดอร์แม่มีอยู่แล้ว หากอัปโหลดขาดกลางทาง ผลลัพธ์จะระบุพาธไฟล์พักที่อาจเหลือบนเครื่องปลายทาง
