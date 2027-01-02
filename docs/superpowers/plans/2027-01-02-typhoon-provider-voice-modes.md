# Typhoon Provider and Voice Modes Implementation Plan
> **For agentic workers:** use superpowers:executing-plans; test-first and verify release.
**Goal:** Integrate actual Typhoon runtime and explicit voice/chat modes with shared TTS.
**Spec:** docs/superpowers/specs/2027-01-02-typhoon-provider-voice-modes.md
**Architecture:** existing model-provider and live-voice Core contracts, new Typhoon HTTP adapter. Explicit mode selection passed to lease; no alternate Core. Shared TTS from ReadAloud configuration.
**Tech Stack:** Node 24, existing browser UI, authenticated local HTTP.
## Tasks
- [ ] Adapter contract tests: catalog, exact model ID/auth, status/load/unload, native PCM WAV answer plus same-model text transcript, cancellation and errors; then implement adapter; no tools advertised.
- [ ] Register Typhoon provider and scheduler capacity, expose model catalog/control status; preserve existing llama.cpp and other providers. Test no synthetic tool call.
- [ ] Explicit live mode/lease and native solo LiveAgent commit, no Supervisor in solo; existing tool-qualified llama path preserved; same validated chat history. Test selection/compatibility.
- [ ] UI five modes and provider/model selection; MCP moved from provider to chat mode, restore normal model, root-only. Update tests for selection and no regression.
- [ ] Separate settings pages STS/STT/TTS+ReadAloud, shared TTS residency and migration; STS keep loaded control capability-aware; test persistence and shared resource.
- [ ] Actual Typhoon server delivery through Nori selected LiveTalk STS and LiveAgent; test text and audio, status, load/unload, cancel. Run full source/UI/portable lifecycle/relocation/Node npm gates, then exact release CI and artifacts.
## Review focus
No model weights in release, no token logged in URL or error, no provider response fabricated, model ID validated, aborted jobs cancelled, no extra TTS on native answer, no MCP provider confusion, separate user preferences retained, real unsupported tools shown as unavailable.
