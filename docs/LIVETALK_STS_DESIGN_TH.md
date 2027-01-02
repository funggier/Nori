# LiveTalk native STS — design and verification plan (2027-01-02)

## Goal
Add a selectable native speech-to-speech conversation mode alongside the existing STT + TTS pipeline. A native audio model replaces the Conversation role while LiveTalk is active. Supervisor and Working/SubAgents use existing role configuration, durable journal, scheduling and authorization unchanged.

## Design commitments
- Preserve old persisted settings/API paths and default to cascade (STT + TTS). Separate native-provider controls; inactive branch retains settings. No fake models or silent fallbacks.
- User selects native STS provider/model from actually supported runtime capabilities. First experimental provider is llama.cpp local endpoint, LFM3-Audio-2B Q4, English demonstration only; native language support is not inferred from text capability. No heavy Typhoon2 download.
- Native conversation uses **one response generation** producing text + audio. If the provider lacks input transcript events (llama.cpp realtime conversation), the already-loaded *same model* performs a separate ASR request solely for Core transcript; no extra conversational generation or cascade-TTS. Label this explicitly in capability, execution and UI. A provider that returns its own user transcript in the response may omit the extra pass.
- Do not use generated assistant text as user transcript. On missing/invalid transcript, no work admission and explicit error. Core seals exactly one user and assistant event with stable IDs, source linkage and model identity; role coordinator processes them once. Normal text conversation and cascade voice remain unchanged. Native output uses the existing PCM stream transport, never read-aloud TTS to regenerate the spoken reply.
- Loopback-only initial llama.cpp server; validate exact endpoint and model; no remote audio by accident. No model weights bundled. External runtime is explicitly identified; do not claim Stop-Nori owns a user-started llama.cpp server. Future Nori-managed portable runtime/module can use same adapter.
- LiveTalk lease owns the socket, audio frames, abort, queue and streaming output. Input is PCM16 mono 16kHz, rate negotiated with provider. Max 120s per utterance (existing limit), bounded chunk/event size, no recording files, no silent drop. End-of-turn and interruption use existing VAD/lease behavior; stop closes only voice, never stops Supervisor or Worker. No duplicate model call or replay of a settled turn.
- Vision of same conversation: selected native model receives current understood state and recent relevant supervisor report/turn text via bounded context. Native messages are shown in normal chat and forwarded to supervisor. Future provider-native speech for unsolicited supervisor reports must be separately scoped and not re-run previous conversation.

## Plan
1. Establish first-provider real baseline; pinned official runner and matching model/projector, verify audio+text reply, ASR side pass, resource use, cancellation. Test only isolated localhost inherited model; no release of weights.
2. Write fixture tests for native adapter WebSocket JSON lifecycle, exact provider/model/URL, PCM validation, same-model ASR after closing voice response and user/assistant transcript distinction. Implement narrow `src/core/live-voice/native-sts.js` adapter with documented endpoints using Node WebSocket/fetch, separate from cascade.
3. Extend LiveTalk settings mode, native endpoint/model inventory and availability; new fields default to cascade; independently retain old settings. Native start refuses unsupported provider/model; add tests for legacy migration, independent modes and scoped lease errors.
4. Bridge native turn audio events and exactly-once durable user/assistant messages into existing role coordinator without calling Conversation again. Preserve selected ordinary chat model for normal text/cascade. Core marks actual native model for reply, Supervisor sees authoritative user transcript, no inferred authorization. Native turn interruption/close does not stop work. Test in real HTTP fixture including no extra conversation/TTS invocation, duplicate final, missing transcript, role isolation, stop, and invalid model claim.
5. LiveTalk UI: mode selector, native provider/model endpoint settings and readiness explanation, hide cascade model controls only in native config while preserving them; real browser proof of audio transport and normal chat transcript; recheck old cascade regression. Mark native experimental / supported languages. Reuse ordinary chat UI and state.
6. Actual model and constrained-resource native LiveTalk proof on Windows CPU through Nori Core, verify timing, same-model ASR transcript, one user/assistant pair and same Supervisor processing. Explicitly report limitations; if provider or transcript approach fails, do not mark available or silently invent an answer. Full integrated source + focused real Chromium, artifact/release only after user direction and verification.

## Review focus
- Status vs selection (unavailable native model must never enable capture or call wrong model).
- Input transcript not returned or response fails/cancels (no bogus user authority; no replay).
- Simultaneous typed input, chat switch, barge-in and Stop during native response; preserve scope and do not interrupt Working.
- Old cascade settings and active user installation untouched.
- Model identity and user-visible provider/source, asset/runtime license; no unapproved network, model redistribution or excessive memory.
