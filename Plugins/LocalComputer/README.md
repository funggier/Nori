# Local Computer — Nori Plugin (adapted from LConnect)

This folder is an independent **copied/adapted** implementation of LConnect 1.3.2 under MIT license.

- `plugin.json` and `skill.md`: Nori Plugin entrypoints and discovery documentation.
- `vendor/lconnect-mcp.mjs`, `vendor/modules/`, `vendor/package*.json`: source copied from `T:\\Space\\Products\\MCPTools\\LConnect` at development time.
- `vendor/LICENSE`: original MIT license text.
- `vendor/node_modules/`: required MCP runtime dependencies **not committed to Git**; included in Nori portable ZIP. Build process should run `npm ci --omit=dev` inside vendor if missing.

No OpenAI tunnel, user credentials or LConnect logs are included. This Plugin runs an MCP stdio subprocess with Nori's own Node runtime. The original LConnect repository is not referenced at runtime.

Default filesystem scope is limited to Nori's own folder by the copied server config. Shell and other powerful OS tools can nevertheless affect the host, so enablement and tool authorization follow the SessionGroup’s Ask or Allow setting.

## สั่งจากแชท

พิมพ์ “หาโปรเซสจาก PID 1234”, “ใครใช้พอร์ต 8787” หรือ “หา blender.exe” ได้โดยตรง เครื่องมือ `local_process_lookup` ตรวจบนเครื่องที่รัน Nori และแสดงทุกเจ้าของพอร์ตที่พบตาม TCP/UDP ใช้ข้อมูล PID และเวลาเริ่มโปรเซสก่อนสั่งหยุดหรือรีสตาร์ต

## Original license and attribution
LConnect (c) its respective authors; see `vendor/LICENSE`. Original repository: https://github.com/funggier/LConnect.

## Desktop, file management and remote targets

Search tools by purpose or exact name in chat. The first LocalComputer search includes the live catalog. See the [Thai v0.39.0 notes](../../docs/RELEASE_NOTES_v0.39.0_TH.md) for SSH profile setup and the new desktop, file and package tools.
