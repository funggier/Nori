# Background Agent, Runtime State และ Persistent Thinking

เอกสารนี้อธิบายสัญญาการทำงานของ Nori Core สำหรับ Background Execution, การอ่านสถานะ Runtime, การบันทึก Context/Thinking และการกู้คืน UI หลัง reconnect

## หลักการเป็นเจ้าของสถานะ

- **Nori Core เป็นเจ้าของงานและสถานะจริง**: execution, job lifecycle, Context supervision, Session Journal และ checkpoint
- **Web UI เป็น Observer / Control Surface**: อ่านสถานะและเหตุการณ์ที่ Core บันทึกแล้วมาแสดงผล ไม่ใช่ runtime owner และไม่ใช่ช่องทางที่โมเดลต้องใช้เพื่อรายงานความคืบหน้า
- การปิดหน้าเว็บ, refresh, SSE/HTTP client disconnect ไม่ใช่คำสั่งหยุดงาน
- การหยุด Core Runtime จริงจึงเป็นการหยุดระบบ ส่วนการหยุดงานเฉพาะรายการต้องผ่าน Core Stop/Cancel lifecycle อย่างชัดเจน

## Runtime State API

อ่านสถานะปัจจุบันของ Session แบบ read-only:

`GET /api/groups/:gid/sessions/:sid/runtime-state`

ข้อมูลประกอบด้วย:

- Group และ Session identity/status
- Provider / Model / Context window ที่กำหนด
- Execution active state, request/attempt และ round
- Live Context snapshot, Native Usage และ rollover configuration/status
- Activity ล่าสุดแบบ bounded page

API นี้ใช้ Core Store เดียวกับ UI และไม่คืน Model Thinking payload เพื่อป้องกันไม่ให้ข้อมูล Thinking ถูกนำกลับเข้า Model Context โดยอัตโนมัติ

โมเดลอ่านข้อมูลเดียวกันได้ผ่าน native tool:

`nori_read_runtime_state`

Tool นี้เป็น read-only เท่านั้น ไม่สามารถเขียนหรือเปลี่ยนสถานะภายใน Core ได้ การค้นประวัติข้อความยังใช้ bounded Session history search/pagination แยกต่างหาก

## Live Context Persistence

Context publisher ต้องบันทึก snapshot ลง Session storage ก่อนส่ง SSE event ไปยัง UI:

1. Provider usage / estimate ถูก normalize โดย Core
2. Context publisher สร้าง snapshot พร้อม Provider, Model, round, phase และ usage fields
3. Core บันทึก snapshot ลง Session state พร้อม `recordedAt`
4. Core จึงส่ง notification ผ่าน SSE หาก client ยังเชื่อมต่ออยู่

เมื่อ UI ปิดหรือ disconnect Core ยังคงบันทึก snapshot ได้ เมื่อ UI กลับมา Context indicator อ่านค่าล่าสุดจาก Core ได้ ไม่ต้องรอให้โมเดลส่งข้อมูลซ้ำ

Native Usage, Provider/Model window, operator-configured window และ Estimate ต้องแยกแหล่งที่มาอย่างชัดเจน ห้ามแสดง Estimate เป็น Native Usage

## Provider-exposed Thinking

Nori บันทึกเฉพาะ Thinking/Reasoning ที่ Provider ส่ง callback หรือ payload เปิดเผยให้จริงเท่านั้น ไม่สร้างหรือคาดเดา hidden chain-of-thought

Thinking events ถูกบันทึกใน Session Activity Journal (`agent-events.jsonl`) พร้อม:

- Provider และ Model
- Attempt / execution round
- Timestamp
- สถานะ partial, final หรือ interrupted
- เนื้อหาเฉพาะส่วนที่ Provider เปิดเผย

Core บันทึกเป็น chunks ระหว่าง generation และ append ลง Journal ก่อนแจ้ง UI ข้อมูลนี้ไม่ถูก inject เข้า Model Context อัตโนมัติ

UI แสดง Thinking เป็น collapsible item ใน Conversation Timeline และเมื่อเปิด Session จะกู้คืน partial Thinking จาก Activity Journal ได้ หากมี Assistant final message แล้ว UI ใช้ Thinking ที่ผูกกับข้อความนั้นแทนการแสดง partial events ซ้ำ

Work/Activity pane ยังคงแยกไว้สำหรับ Tool และงานที่กำลังทำ โดยไม่ใช้แทน Conversation Timeline

## Model-initiated progress

การรายงานความคืบหน้าเป็นพฤติกรรมปกติของโมเดล/Agent ไม่ได้ขึ้นกับ UI:

- `nori_publish_response` ใช้ส่ง Assistant milestone/คำตอบระหว่างงานที่ยังดำเนินต่อ
- `nori_continue_execution` ใช้บันทึก progress/checkpoint และดำเนินงานต่อใน Context รอบใหม่
- Core เป็นผู้บันทึกข้อมูลลง Journal/Checkpoint ก่อนส่ง notification
- UI โหลดข้อความและ Activity ที่จัดเก็บแล้วมาแสดง

ไม่จำเป็นต้องสร้าง Task UI ใหม่เพียงเพื่อแสดงความคืบหน้า

## Disconnect และ Reconnect

เมื่อ Browser/SSE client disconnect:

- Core-owned AbortController และ Job lifecycle ยังคงทำงาน
- การปิด HTTP response ไม่ยกเลิก Model/Tool execution
- Assistant result, Context snapshot, Thinking และ Activity ยังคงถูกบันทึก

เมื่อ UI กลับมา:

1. โหลด Session messages และ Activity จาก Core
2. คืนค่า partial Thinking จาก Activity Journal
3. ตรวจ active chat ticket ผ่าน `GET /api/groups/:gid/chat/requests/:requestId`
4. หาก ticket อยู่ในสถานะ paused และมี `workCheckpoint` ให้แสดงสถานะ checkpoint ที่บันทึกแล้ว
5. Poll ticket จนสถานะ settled โดยไม่ replay Tool Effect

SSE เป็นช่องทางสื่อสารแบบ realtime เท่านั้น ไม่ใช่ source of truth

## Context continuation และ Auto Rollover

Nori มีสองกลไกที่แยกหน้าที่:

- **Same-Session Core continuation**: ต่อ Context ภายใน Session เดิมที่ safe model/tool boundary โดยตรวจ native usage, checkpoint และ effect settlement ก่อนดำเนินต่อ
- **New-Session Auto Rollover**: สร้าง successor Session หลัง Chat เมื่อเข้าเงื่อนไขและผ่าน safety gates

Auto Rollover ใช้ matching provider-native usage และ resolve Context Window ตาม Provider:
- Ollama: active runtime Context Window
- OpenRouter / OpenCode / ChatGPT: Provider model catalog เมื่อมีข้อมูล
- Operator-configured Context Window: fallback เมื่อกำหนดไว้ชัดเจน

การไม่มี Native Usage/Window ที่เชื่อถือได้ต้องไม่ถูกแทนด้วยค่าที่เดาเอง และยังคง guard สำหรับ Durable Task / Agent Tool activity ไว้จนกว่าจะมี resumable-work protocol ที่พิสูจน์ความปลอดภัยแล้ว

ห้าม handoff ขณะ effect ยัง dispatching/uncertain และห้าม replay Tool Effect เพื่อแก้ปัญหา Context

## Verification

ชุดทดสอบที่ใช้ตรวจพฤติกรรมนี้ประกอบด้วย:

- Runtime State API และ model tool read-only
- Live Context persistence และ restore หลัง Store reconstruction
- Client disconnect ระหว่าง generation แล้ว Core ทำงานต่อและ persist ผล
- Provider-exposed Thinking ถูก persist ระหว่าง generation และไม่ถูกคืนเข้า Runtime State tool
- Browser E2E: Thinking แสดงใน Conversation Timeline, refresh แล้ว restore, pause แล้วกู้คืน checkpoint notice
- Provider-native usage / model-catalog rollover และ safe no-replay guards

ผลทดสอบ source-stage ก่อนหน้าอ้างอิงใน OUnderstanding Revision 282–285 โดยผลดังกล่าวยังไม่ใช่หลักฐานว่าได้ deploy ไปยัง Installed Runtime แล้ว

### Live qualification — 24 ธันวาคม 2026

ทดสอบจาก Source of Truth ปัจจุบัน โดยใช้ Node ที่ bundled อยู่ใน test runtime:

- Full test suite: 519 tests, 517 passed, 0 failed, 2 skipped; process exit code 0.
- Real Chrome Browser E2E: 1 passed, 0 failed, 0 skipped. ครอบคลุม Timeline Thinking, refresh recovery, Pause checkpoint และการไม่ dispatch Tool ที่ยังรอ Ask approval.
- Live Core + Ollama integration ใน isolated temporary Data directory: ใช้ `qwen3.5:2b`; Assistant ตอบ `OK`; Native Usage = 1,614 prompt / 2 completion tokens.
- Core บันทึก Live Context ลง Session storage พร้อม `recordedAt`; active Runtime Context Window = 32,768 tokens, source = `ollama_active_runtime`.
- Runtime State API คืนค่า Native Usage และ Live Context ที่ตรงกับ Session storage, รายงาน execution inactive หลังจบงาน และไม่เปิดเผย Model Thinking ใน Activity payload.
- Direct Ollama Adapter check ยืนยันว่าเมื่อกำหนด `numCtx=8192`, `activeContextWindow()` อ่านค่าจริงจาก `/api/ps` ได้ 8,192 tokens.

การทดสอบ Live Core ข้างต้นใช้ Source ปัจจุบันและ temporary Data แยกจากข้อมูลผู้ใช้ ไม่ได้แก้ไขหรือ deploy ทับ Installed Runtime v0.45.7. Runtime v0.45.7 ยังเป็น test installation; v0.45.8 GitHub release/tag ยังคงเป็น immutable baseline.

OpenRouter และ OpenCode ยังไม่ได้ live qualification: ไม่พบ persisted API-key settings ใน test runtime. ChatGPT Provider ยังไม่ได้ live qualification. ต้องทดสอบ Provider เหล่านี้เมื่อมีการเชื่อมต่อที่พร้อมใช้งาน โดยไม่ใช้ mock result แทนหลักฐาน live.

### Installed test runtime qualification — 24 ธันวาคม 2026

ทดสอบกับ Installed Runtime จริงหลัง deploy Source WIP ปัจจุบัน:

- Installed path ยังคงชื่อ `Nori-v0.45.7-Portable-Windows-x64` แต่ package ที่รันเป็น `0.45.8`; bundled Node.js = `v24.18.0`.
- Deploy จาก `T:\Space\Projects\ProjectsAI\Nori` ไปยัง test runtime โดย preserve `Config`, `Data`, `Runtime` และ custom port-8898 launcher. สำรอง App, Config และ Data ก่อนเปลี่ยนไฟล์.
- Source/Installed tracked-file parity: 645/645. Config และ Data backup ตรงกับต้นฉบับ ณ เวลาก่อน deploy. Runtime binaries ไม่ถูกเขียนทับ.
- Full test suite จาก Installed Runtime: 519 tests, 517 passed, 0 failed, 2 skipped; exit code 0.
- Real Chrome Browser E2E จาก Installed Runtime: 1 passed, 0 failed, 0 skipped.
- Live Installed Core + Ollama `qwen3.8:27b` ใน SessionGroup `Runtime Qualification 2026-12-24`: Assistant ตอบ `LIVE_RUNTIME_OK`; Native Usage = 1,865 prompt / 42 completion tokens; Context = 1,907 tokens; Understanding = 131 estimated tokens.
- ระหว่าง Main Chat, Active Runtime Context Window = 32,768 tokens, source = `ollama_active_runtime`; configured window ไม่ได้ตั้งไว้. Session บันทึก `lastContext.recordedAt`, `lastUsage.source=ollama_native`, และ checkpoint status `complete`. Initial run ก่อน Context pinning fix พบ `/api/ps` ลดเป็น `context_length=2048` หลัง auxiliary consolidation; follow-up regression และผลแก้ไขอยู่ในหัวข้อ Context allocation pinning ด้านล่าง.
- Understanding lifecycle: Analysis สำเร็จ, Semantic Consolidation สำเร็จ, finalRevision = 1, pendingCount = 0; execution inactive และ Session idle.
- HTTP test client timeout ที่ 240 วินาที แต่ Core ทำงานต่อและบันทึก Assistant/Native Usage/Context/Understanding จน ticket เป็น `completed` ภายหลัง. เป็นหลักฐาน Live ว่า client disconnect/timeout ไม่ได้ยกเลิก Core execution.
- Local ChatGPT-MCP loopback: initialize HTTP 200, notifications/initialized HTTP 202, tools/list HTTP 200 with 13 tools, และ read-only `nori_list_session_groups` tools/call HTTP 200.
- External ChatGPT-MCP Tunnel ยังไม่ผ่าน qualification: tunnel-client doctor ผ่าน, local MCP initialize/tools/list ใช้งานได้, และ metadata fetch สำเร็จ แต่ health retry 30 ครั้งยังรายงาน `no successful control-plane poll observed`; startup script จึงหยุด tunnel-client และคืนสถานะ STOPPED. ไม่ถือว่า external tunnel เชื่อมต่อสำเร็จ.

Backup path: `T:\Space\Products\NoriAgent\Backups\Nori-v0.45.7-pre-rev286-20261224`.

### Context allocation pinning follow-up — 24 ธันวาคม 2026

พบว่าเมื่อ Session ไม่มี operator-configured Context Window, Main Chat อาจใช้ Active Ollama allocation ที่มีอยู่ แต่ Auxiliary Semantic Consolidation อาจทำให้ Ollama โหลดโมเดลเดิมใหม่ด้วย default window ที่เล็กกว่า.

แก้ใน `src/server.js`:

- `pinnedContextWindow` เริ่มจากค่าที่ผู้ใช้กำหนดเท่านั้น.
- Main Chat และ pre-action Analysis ยังคงไม่ส่ง `num_ctx` เมื่อ `contextWindow=null`, จึงรักษา Provider Default behavior.
- หลัง Main Chat response, `refreshWindow(true)` อ่าน Active Runtime Window จริงและ pin ค่านั้นให้ same-turn auxiliary calls.
- Analysis/Consolidation ที่ใช้ model เดียวกันจึงไม่ทำให้ Ollama เปลี่ยน allocation โดยไม่ตั้งใจ.
- เมื่อผู้ใช้กำหนด Context Window เอง ค่านั้นมี precedence และไม่ถูกเขียนทับด้วย Runtime telemetry.
- Runtime allocation ไม่ถูก persist กลับเป็น operator configuration.

Regression tests เพิ่ม 3 กรณี: active window มีอยู่ก่อน interaction, model ถูกโหลดระหว่าง Analysis, และ operator-configured window มี precedence. ปรับ execution-settings continuation test ให้ตรวจ provider-default semantics และ auxiliary pinning.

ผลทดสอบหลังแก้:

- Full Installed Runtime suite: 522 tests, 520 passed, 0 failed, 2 skipped; exit code 0.
- Real Chrome Browser E2E จาก Installed Runtime: 1 passed, 0 failed, 0 skipped.
- Live Ollama regression ใช้ `qwen3.8:27b` ที่ preload ด้วย Context Window 32,768; Session `contextWindow=null`.
- Main Chat ตอบ `CONTEXT_PIN_OK`; Native Usage = 2,244 prompt / 31 completion tokens; Context = 2,275 tokens; Understanding = 331 estimated tokens.
- ระหว่าง Semantic Consolidation, Ollama `/api/ps` ยังคงรายงาน `context_length=32768`, ไม่ลดลงเป็น 2,048.
- หลังงานเสร็จ Ollama ไม่มี model ค้างใน `/api/ps` (model ถูก unload/หมด keep-alive); Session ยังคง persist `windowTokens=32768`, `windowSource=ollama_active_runtime`, `configuredWindowTokens=null`.
- Core execution inactive, ticket completed และ Session ยังคง `contextWindow=null`. Understanding lifecycle ปิดงานที่ `finalRevision=2`, `pendingCount=0`.

ผลนี้ยืนยันว่า Context pinning แก้การเปลี่ยน allocation ระหว่าง Main Chat และ Auxiliary Consolidation โดยไม่เปลี่ยน operator setting.

Installed Runtime v0.45.7 เป็น test installation ที่ผู้ใช้อนุญาตให้แก้ไขและ deploy ได้; การทดสอบนี้ไม่ได้แก้ GitHub Release/Tag `v0.45.8`, ไม่ได้ commit หรือ push Source และยังคงเก็บ Source WIP ทั้งหมดไว้.

### ChatGPT-MCP Tunnel discovery and lifecycle follow-up — 24 ธันวาคม 2026

ผู้ใช้รายงานว่าเปลี่ยน ChatGPT Plugin เป็น ChatGPT-MCP และกด Refresh tools แล้วไม่พบเครื่องมือ. ตรวจสอบ Log และพบสาเหตุสองชั้น:

1. Profile เดิมไม่ได้กำหนด `control_plane.poll_channels`; tunnel-client จึงใช้ unscoped polling และรอ startup OAuth/Harpoon catalog ก่อนเริ่ม Poll ทั้งที่ Nori ใช้ Static Credential ผ่าน `main` และไม่มี Harpoon target. เพิ่ม `control_plane.poll_channels: [main]` ใน profile generator เพื่อจำกัด Poll เฉพาะ channel ที่ Nori ใช้งานจริง. เป็น supported configuration ตาม tunnel-client v0.0.23; ไม่ได้ปิดหรือผ่อน health check.
2. Start script ตรวจ `--require-control-plane-poll` เพียง 30 รอบ x 1 วินาที แต่ first long poll ใช้เวลาสูงสุด 30 วินาทีและมี deadline guardrail 5 วินาที จึงหยุด client ก่อน poll แรกจบ. เพิ่ม startup health retry เป็น 60 รอบ พร้อม comment ระบุเหตุผล.

การทดสอบรอบแรกที่เรียก Start script ผ่าน LConnect managed process ทำให้ Tunnel ทำงานและรับคำสั่งจริงได้ชั่วคราว แต่ process หายหลัง parent managed process จบ. จึงไม่ถือว่าเป็น lifecycle ที่เสถียร. ตรวจ Log พบว่า ChatGPT connector ส่ง `openai-mcp-discover`, `tools/list` และ command อื่นเข้าช่อง `main` และ Tunnel forward ไป Nori ได้จริงก่อน process ถูกหยุด.

แก้ lifecycle โดย restart Nori Core ผ่าน custom `Start-Nori-8898.cmd` ที่เก็บไว้เดิม เพื่อให้ Nori Core เป็นเจ้าของการ start Tunnel ตาม `connectConfiguredChatGPTMcpTunnel()` แทนการ launch Tunnel จาก LConnect process. หลัง restart:

- Nori Core PID 11340, API HEALTHY, package v0.45.8.
- Tunnel client PID 25612, version 0.0.23; `healthz=200`, `readyz=200`, Control-plane poll PASS และ Local MCP endpoint PASS.
- ChatGPT-MCP calls ผ่าน connector สำเร็จ: `nori_runtime_info`, `nori_list_session_groups` และ `nori_discover_tools`.
- `nori_discover_tools` สำหรับ LocalComputer คืน catalog รวม 163 tools; sample tools และ JSON schemas ถูกต้อง.
- ต้องตรวจเพิ่มว่า Core-owned Tunnel process ยังอยู่หลัง startup เกิน 60 วินาที และลอง Refresh tools ใน ChatGPT UI อีกครั้ง; ห้ามอ้างว่า UI refresh ได้รับการยืนยันแล้วจนกว่าจะมีหลักฐานจากผู้ใช้หรือ connector catalog.

แก้ `scripts/Status-Nori.ps1` ให้ fallback อ่าน `NORI_LAN_PASSWORD` assignment จาก `Start-Nori-<port>.cmd` ที่ตรงกับ URL port โดยอ่านไฟล์และใช้ secret ใน memory เท่านั้น; ไม่ execute launcher, ไม่ copy secret ลงไฟล์, ไม่แสดง secret. ทดสอบแล้ว Status-Nori รายงาน PID 23068 / API HEALTHY version 0.45.8 ก่อน restart.

Regression coverage เพิ่ม:
- `tests/chatgpt-mcp-tunnel.test.ps1` ตรวจ profile มี `poll_channels: [main]`.
- `tests/chatgpt-mcp-tunnel-contract.test.js` ตรวจ main-only poll scope และ health retry 60 วินาที.
- `tests/status-nori-auth.test.js` ตรวจ fallback credential resolution โดยไม่ execute/print launcher secret.

ผล verification จาก Installed Runtime หลังการเปลี่ยนแปลง:
- Full Node suite: 523 tests, 521 passed, 0 failed, 2 skipped; exit code 0; ~64.3 วินาที.
- Real Chrome Browser E2E: 1 passed, 0 failed, 0 skipped.
- Targeted Node tunnel/auth tests: 4 passed, 0 failed.
- PowerShell tunnel profile/DPAPI test: PASS.
- PowerShell parser checks: PASS.
- `git diff --check`: PASS.
- Source/Installed SHA-256 parity สำหรับ 7 ไฟล์ที่เปลี่ยนในรอบนี้: 7/7 ตรงกัน.
- `Status-Nori.ps1` หลัง restart ยังต้องทดสอบซ้ำกับ PID ใหม่; custom launcher และ Config/Data/Runtime ยังถูกเก็บไว้.

Backup เพิ่มเติมสำหรับ tunnel/profile tests ก่อนแก้: `T:\Space\Products\NoriAgent\Backups\Nori-v0.45.7-pre-chatgpt-main-poll-20261224`.

ไม่มี commit, push, tag, publish หรือ release. GitHub v0.45.8 release/tag ยังคง immutable; Source WIP คงอยู่ใน working tree.
### Tunnel ownership isolation and Context persistence efficiency — 24 ธันวาคม 2026

หลังเพิ่มการเริ่ม Tunnel ผ่าน Nori Core พบ Regression เพิ่มเติม: `closeRuntime()` ของ isolated test app เรียก `chatgptMcpTunnel.stop()` แบบ unconditional แม้ test app ใช้ temporary Data directory และไม่ได้เป็นเจ้าของ connection settings ของ Installed Runtime. ชุด `chatgpt-mcp.test.js` จึงสามารถหยุด Tunnel จริงของ Nori หลังจบ test suite ได้.

แก้โดยเพิ่ม `shouldStopChatGPTMcpTunnel()` และให้ `closeRuntime()` หยุด Tunnel เฉพาะเมื่อ ChatGPT-MCP เปิดใช้งานและ app นั้นมี ownership evidence อย่างน้อยหนึ่งข้อ: injected tunnel manager, pending auto-connect หรือ connection settings file ของ data directory นั้น. Test app ที่ใช้ temporary Data และไม่มี tunnel settings จึงไม่หยุด Tunnel ของ Installed Runtime. เพิ่ม `tests/chatgpt-mcp-tunnel-lifecycle.test.js` ครอบคลุม ownership, pending start, configured settings และ disabled state.

ผลทดสอบ Regression ที่สำคัญ: หลัง deploy ownership guard และ restart Nori Core แล้ว รัน Full Installed Runtime suite และ Real Chrome Browser E2E ขณะ Tunnel ทำงานอยู่. หลังทั้งสองชุดทดสอบเสร็จ Tunnel ยังคง RUNNING และ ChatGPT-MCP connector ยังเรียก `nori_runtime_info` ได้สำเร็จ. นี่เป็นการยืนยันว่า test app ไม่ได้หยุด Core-owned Tunnel อีกต่อไป.

ตรวจพบอีกประเด็นด้านประสิทธิภาพ: Context UI publisher ส่ง event ทุกประมาณ 150 ms แต่เดิมทุก event เขียน `session.json` ผ่าน `recordLiveContext()` ทำให้เกิด disk write หลายครั้งต่อวินาทีโดยไม่จำเป็น. เพิ่ม `createContextPersister()` แยก live SSE emission ออกจาก durable persistence:
- UI ยังคงรับ live Context updates ตาม publisher interval เดิม.
- Durable persistence ทำเมื่อ token delta ถึง 128 tokens, ผ่านช่วงเวลา 2 วินาที, metadata สำคัญเปลี่ยน (provider/model/window/source/phase/round/native usage) หรือ flush ตอนจบ/ยกเลิกรอบ.
- หาก storage write ล้มเหลว persister จะไม่ mark snapshot ว่าสำเร็จและจะ retry ใน emission ถัดไป.
- Snapshot สุดท้ายถูก flush เสมอ; identical final snapshot ไม่เขียนซ้ำ.
- เพิ่ม tests ใน `tests/context-telemetry.test.js` สำหรับ rate limit, material changes, final flush และ retry หลัง transient failure.

ผล verification หลัง deploy ทั้งสองการเปลี่ยนแปลง:
- Full Installed Runtime Node suite: 526 tests, 524 passed, 0 failed, 2 skipped; exit code 0; duration ~28.8 วินาที.
- Real Chrome Browser E2E: 1 passed, 0 failed, 0 skipped.
- Targeted ChatGPT-MCP lifecycle tests และ Context telemetry tests ผ่าน.
- PowerShell tunnel profile/status syntax tests ผ่าน; `git diff --check` PASS.
- Source/Installed tracked-file parity: 645/645 ตรงกัน, missing 0, mismatch 0.
- หลัง Full suite และ Browser E2E: Nori Core PID 28588, package v0.45.8, API HEALTHY; Tunnel PID 20680, uptime อย่างน้อย 152 วินาที, healthz 200, readyz 200, Control-plane poll PASS, Local MCP endpoint PASS.
- ChatGPT-MCP connector call `nori_runtime_info` หลังจบชุดทดสอบยังสำเร็จ.
- `Status-Nori.ps1` fallback credential discovery และ `Status-Nori-ChatGPT-MCP-Tunnel.ps1` ผ่านหลัง Core restart; ไม่มี credential แสดงใน output.

Backup ก่อน deploy Context persister: `T:\Space\Products\NoriAgent\Backups\Nori-v0.45.7-pre-context-persist-throttle-20261224`.
Backup ก่อน deploy Tunnel ownership guard: `T:\Space\Products\NoriAgent\Backups\Nori-v0.45.7-pre-tunnel-ownership-guard-20261224`.

ไม่มี commit, push, tag, publish หรือ release. GitHub v0.45.8 release/tag ยังคง immutable; Source WIP อยู่ใน working tree.