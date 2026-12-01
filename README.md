# Nori 🍙

**Nori** is a local-first, **portable/relocatable** AI Agent workspace built around **SessionGroups**, an independent Core API and an interchangeable model-provider design.

**Implementation status (2026-12-01): Nori MVP 0.1.0 is implemented and tested with Ollama.** This is not a complete autonomous agent; features marked *planned* below are not yet available.

## Start (Windows)

**Development folder:** `T:\Space\Projects\ProjectsAI\Nori`

**First AI provider:** Ollama is a **separate external service** that Nori connects to over HTTP. Ollama is **not bundled** in Nori or required to reside in its folder.

1. Start Ollama separately on your PC (`ollama serve` if not already running) and confirm it has a chat model (`ollama list`).
2. Double-click `Start-Nori.cmd`.
3. Open **http://127.0.0.1:8787/**.
4. Create a **SessionGroup** from the left navigation, create or select a **Session** inside that group, select an installed Ollama model at the bottom of chat and send a message.
5. Optionally choose `Think: Auto / On / Off` in the chat composer; this option persists per Session.

The starter automatically prioritizes a bundled `Runtime/node.exe`; it falls back to installed Node.js (22+) for source/development use. The standalone ZIP includes its own Node executable: end users **do not install Node separately**.

## Create a portable ZIP

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Build-Portable.ps1
```

Output: `dist/Nori-Portable-Windows-x64.zip` and corresponding unpacked folder. Extract anywhere and run `Start-Nori.cmd`. Local settings and state live under Nori by default; the ZIP deliberately **does not contain** any existing `Data/`, credentials or local overrides.

Configuration example: `Config/Local.example.cmd`; copy to `Config/Local.cmd` to customize `NORI_PORT`, `NORI_OLLAMA_URL`, etc. Absolute paths for **external** Ollama installations do not appear in Nori settings. External services still must be installed/run separately on a reachable endpoint.

## Available now

- Browser chat UI with ChatGPT-Projects-style **SessionGroup-only** navigation. No standalone chat outside a group.
- Independent **HTTP Core API** and streaming Ollama chat replies (SSE).
- Multiple SessionGroups and child Sessions; chat history, group metadata and checkpoint metadata persisted to local `Data/` folders.
- Chat model picker populated from **real installed Ollama models**, per-Session model selection and per-response model metadata.
- Thinking mode control (Auto/On/Off) per Session. It is a provider option, not a guarantee that a given model supports thinking.
- Local Global Memory (user preferences) and **local** Group Understanding, with optimistic revision checks; manual Ollama-powered summary of Session messages.
- One Unified Plugin Registry for Skill Only, Tool Only and Skill+Tools. Finds metadata and reads `skill.md` on demand. **Tool execution remains unimplemented.**
- Localhost-only HTTP server. Nori can run without the browser open; state lives in Core.

## Planned / not yet implemented

- External **OngoingUnderstanding MCP integration per group**, autonomous Context/Session handoff, durable task scheduling/agent-loop and verified side-effect ledger.
- OpenAI API, OpenRouter, OpenCode and ChatGPT browser-login adapters (browser-login feasibility and terms require review).
- Plugin execution, access policy per group, installation/management, Skills invoking tools, multi-user and authenticated LAN support.
- Full model capability detection, richer output controls, conversation summarization across very long contexts, automated memory updates.
- Product release / signed installer. **The standalone portable ZIP is a build artifact, not a public GitHub Release.**

**Security:** This MVP has no authentication. The server intentionally rejects non-loopback listen addresses; do not expose it using a tunnel, reverse proxy or firewall port forwarding.

## Project docs

- [คู่มือเริ่มต้นและ API](docs/USAGE_TH.md)
- [วิสัยทัศน์และหลักการ](docs/VISION_TH.md)
- [SessionGroup Architecture](docs/SESSION_GROUP_ARCHITECTURE_TH.md)
- [Unified Plugin Architecture](docs/PLUGIN_SYSTEM_ARCHITECTURE_TH.md)
- [Browser UI & API](docs/WEB_UI_API_ARCHITECTURE_TH.md)
- [Roadmap](docs/ROADMAP_TH.md)
- [Decision Log](docs/DECISIONS_TH.md)

## Tests

```powershell
npm test
node tests/live-ollama-smoke.js qwen3.5:0.8b
powershell -NoProfile -ExecutionPolicy Bypass -File .\\tests\\portable-relocation-smoke.ps1
```

The first command uses a fake Ollama backend and does not require Ollama running. The second sends a short request to **real Ollama** and requires the specified model to be installed; test data is isolated in a temporary directory and removed afterward.
