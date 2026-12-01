# Nori — Decision Log

Last updated: 2026-12-01

## Confirmed project choices

- Local folder: `T:\Space\Projects\ProjectsAI\Nori`; repository `https://github.com/funggier/Nori` (initially private).
- **Nori itself must be portable and relocatable**; config, data, plugin folders and runtime are relative to its folder where feasible.
- **Ollama is only an external provider**, not included in the Nori program or its portable ZIP. It connects over configurable `NORI_OLLAMA_URL`. This is the first provider to implement and test.
- Minimal new Agent Core, model-agnostic through adapters; avoid inheriting an unnecessarily complex framework.
- SessionGroup-only chat UI similar to ChatGPT Projects; SessionGroup as parent directory, Sessions inside.
- API-first, Browser-first: no business logic exclusively inside UI; API server remains independent.
- Local Global Memory (preferences) separate from per-SessionGroup Understanding; external OngoingUnderstanding per Group and automatic continuity planned.
- One Unified Plugin System for Skill Only / Tool Only / Skill+Tools; find by metadata, inspect `skill.md`, then load chosen tool descriptions, check permissions and invoke (invocation planned).
- Model Picker in Chat per Session, switch models without losing Session history.
- Future providers considered: OpenAI API, OpenRouter, OpenCode and ChatGPT browser authentication; web auth needs feasibility/terms review.

## Implemented in 0.1.0

- Node.js HTTP Core, HTML/CSS/JS Web UI, Ollama adapter and SSE chat.
- Group + Session CRUD (create, list, rename via API), persistent history, manual local Understanding revision and summarization, Global Memory.
- Plugin discovery and documentation reading (no actual invocation).
- Build script for Windows-x64 portable ZIP including Node.js runtime.
- Localhost-only default because authentication is not built yet.

## Still open

- Backend/framework evolution, SessionGroup synchronization with **external** OngoingUnderstanding MCP, autonomous handoff, reliable tool execution.
- Choice of license, model capabilities, login/LAN policy, backup and migration, GUI visual tests.
- Providers besides Ollama, Group plugin permissions and advanced agent workflows.

## Evidence policy

A passing integration test proves the tested API path only, **not** agent-level autonomy or successful tool use. The current MVP should not be described as the complete autonomous Agent originally envisioned.
