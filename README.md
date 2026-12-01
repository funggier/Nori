# Nori 🍙

**Nori** is a portable/relocatable, API-first, model-agnostic AI Agent workspace built around **SessionGroups**. **Ollama is the first external model provider, not part of the Nori installation.**

## Status — 0.4.0 (Windows MVP)

Implemented and exercised on Windows 10:

- Browser UI: SessionGroups with child Sessions, Chat history, Ollama model picker and SSE responses
- Core HTTP API: Group/Session persistence, local Global Memory and local Group Understanding
- **Local Computer Plugin**: copied/adapted from MIT-licensed LConnect 1.3.2 into Nori, with 154 MCP tools, `skill.md`, unified Plugin discovery, always-readable metadata, enable/disable per Group, configurable **Ask Before Use / Allow All**, short-lived single-use tickets and audit
- **Five portable Skill-only Plugins**: ThinkingCNX, ThinkingAR, ThinkingEVO, MakePortableProgram and MakeModularProgram, copied from installed sources with 23 reference files. They use the unified Plugin registry, support per-Group enable/disable and on-demand allowlisted reference reading; no Tool permissions are granted by Skills.
- **Agent Tool Calling in Chat**: Ollama native tool calls → Plugin Discovery → skill.md → selected Tool Schema → execution via Core permissions; inline Ask Before Use approval, Allow All execution without repeated prompts, event traces and restart-safe interrupted state
- **Start / Stop / Status**: portable Windows launch controls, PID + creation time + command-line identity checking, duplicate-start handling
- Windows-x64 portable ZIP with bundled Node.js and copied Local Computer MCP dependencies, no separate Node installation on target
- Ollama independent service, configurable URL

**Not implemented yet:** external OngoingUnderstanding MCP synchronization, durable autonomous task scheduling and cross-Session handoff, authentication for remote access, provider adapters for OpenAI/OpenRouter/OpenCode/ChatGPT. Nori supports **model-driven tool selection in a single chat turn**, but is not yet a fully autonomous long-running Agent.

## Run in your project folder

Project: `T:\Space\Projects\ProjectsAI\Nori`

GitHub: https://github.com/funggier/Nori

1. Start **Ollama** separately; confirm models are installed (`ollama list`).
2. Run `Start-Nori.cmd` to start Nori in the background.
3. Open http://127.0.0.1:8787/
4. Use `Status-Nori.cmd` to verify state and `Stop-Nori.cmd` to stop only this folder's Nori process tree.
5. Create a SessionGroup, then a Session, select a model in Chat and send messages.

If using the development folder, Node.js 22+ is required **unless** you place `Runtime/node.exe` under Nori. The portable ZIP already contains this runtime.

## Local Computer Plugin

1. Create or select a SessionGroup.
2. Choose **Plugins → Local Computer**.
3. Read the Plugin's `skill.md`, then enable the Plugin for **this group only**.
4. Inspect available Skill and Tool metadata even while the Plugin is disabled. Choose **Ask Before Use** (default) or **Allow All** (requires a risk-acknowledgement confirmation) per group.
5. In Chat, enable the **Tools** checkbox and use an Ollama model that supports native Tool Calling (tested: `qwen3.5:4b`). Nori discovers the Plugin, reads `skill.md` and inspects selected Tool Metadata automatically. Ask mode shows a confirmation card in chat; Allow All skips per-call confirmation. Manual Tools in Plugin Manager remain available.

The Plugin **runs inside Nori's own folder** via a child MCP stdio process. It does not use, change or depend on the original `T:\Space\Products\MCPTools\LConnect` at runtime. The original MIT license is preserved in `Plugins/LocalComputer/vendor/LICENSE`.

**Security:** Loopback-only. No user authentication yet; Tool permissions and on-screen confirmations are not an OS security boundary or protection from malicious local programs. Some tools (Shell, Process, Browser, Services) can affect the whole Windows user account. **Never expose this MVP to LAN, a tunnel or the public internet.**

## Portable package

Run on the build machine:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build-Portable.ps1
```

Generated folder/ZIP: `dist/Nori-Portable-Windows-x64/` and `dist/Nori-Portable-Windows-x64.zip`.

The ZIP includes Windows Node.js runtime, source and Plugin dependencies. It omits `Data/`, user credentials, LConnect local secrets and Nori machine-specific `Config/Local.cmd`. Extract the ZIP to another drive/folder, keep its internal folder structure, then use Start/Status/Stop commands. The only external requirement for Ollama chat is a running Ollama service at the configured endpoint.

To customize settings, copy `Config/Local.example.cmd` to `Config/Local.cmd`.

## Tests

```powershell
npm test
node tests/local-computer-live-smoke.js
node tests/live-agent-smoke.js qwen3.5:4b
node tests/live-real-mcp-agent-smoke.js qwen3.5:4b
node tests/live-ollama-smoke.js qwen3.5:0.8b
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\portable-lifecycle-smoke.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\portable-relocation-smoke.ps1
```

## Documentation

- [คู่มือใช้งานภาษาไทย](docs/USAGE_TH.md)
- [Start / Stop / Status](docs/LIFECYCLE_TH.md)
- [Local Computer Plugin](docs/LOCAL_COMPUTER_PLUGIN_TH.md)
- [AI Tool Calling in Chat](docs/AGENT_TOOL_CALLING_TH.md)
- [นำเข้า 5 Skill-only Plugins](docs/IMPORTED_SKILLS_TH.md)
- [Unified Plugin Design](docs/PLUGIN_SYSTEM_ARCHITECTURE_TH.md)
- [Browser/API Design](docs/WEB_UI_API_ARCHITECTURE_TH.md)
- [SessionGroup Architecture](docs/SESSION_GROUP_ARCHITECTURE_TH.md)
- [Roadmap](docs/ROADMAP_TH.md)
- [Decision Log](docs/DECISIONS_TH.md)
