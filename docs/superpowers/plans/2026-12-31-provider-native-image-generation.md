# Provider-native image generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Native image generation as a single Nori capability, producing reusable files.

**Architecture:** Preserve the current text and role scheduler; add image-specific adapter methods and common validated artifact publishing. Explicit model and provider selection, no paid retries, preserve runtime evidence.
**Tech Stack:** Node.js ESM, existing authenticated provider transports, SSE, ChatAttachments, node:test.
**Spec:** docs/superpowers/specs/2026-12-31-provider-native-image-generation-design.md

## Global Constraints
Complete Supervisor qualification first; do not mix unfinished test source or alter user's live runtime. No local diffusion, automatically selected alternate provider, new credentials, or unapproved paid live tests. One user-authorized ChatGPT image test with 6.2 Sol or lighter eligible model, via Nori SubAgent only after fixtures. No image bytes/keys in model context. Do not claim successful generation without exact bytes read back.
## Review Focus
- malformed base64, wrong format, oversized bytes -> reject (task 1)
- image-only entries must never appear in chat model selector (tasks 2-3)
- provider account not configured, no supported endpoint, quota/unsupported -> explicit status (tasks 2-3)
- timeout/abort after dispatch -> uncertain, never automatically re-charge (task 4)
- duplicate tool call/restart or session deletion -> reuse verified artifact or block uncertain dispatch, existing retention rules (task 4)

### Task 1: common bounded image result
Files: src/core/provider-images.js, tests/provider-images.test.js.
- [x] Tests first: valid 1x1 PNG base64 returns Buffer and png; JPEG/WebP signature, invalid base64 and mismatched declared MIME reject; maxBytes enforcement; returned URL not blindly fetched.
- [x] RED node --test tests/provider-images.test.js.
- [x] Implement parseImageResult and validateImageRequest (nonempty bounded prompt, raster-only output, safe basename) with strict byte format validation.
- [x] GREEN; use existing attachment put with Buffer stream when publishing.
### Task 2: hosted native image adapters
Files: src/core/openrouter.js, src/core/opencode.js, tests/provider-images.test.js, corresponding provider tests.
- [x] Red tests verify OpenRouter /images/models and /images exact body, OpenCode console catalog image-only models + provider-specific verified routes, forbidden Go/free, unknown model no dispatch; successful bytes, failure 429; 402 is preserved by existing provider HTTP error mapping.
- [x] Implement separate imageModels and generateImage methods; filter live catalog, preserve text model list, authenticated request timeout appropriate, explicitly one image. OpenCode only advertise supported route families with verified metadata.
- [x] Green and existing provider tests.
### Task 3: ChatGPT plan and common Core routing
Files: src/core/chatgpt.js, src/core/model-providers.js, tests/provider-images.test.js.
- [x] RED tests: selected signed-in account public /responses, stream true/store false, force image_generation tool only supported selected model; response.completed with image result passes, partial-only/incomplete/failed/unsupported/429 never reported success; no new default API key or distinct account fallback.
- [x] Implement imageModels/capability status (unknown when catalog has no entitlement); generateImage with existing credential/profile and public supported route, decode completed output. Common routes by explicitly selected provider/model, enforce authorization and same scheduler where applicable.
- [x] GREEN. Report account eligibility; after fixture and full tool integration, use one authorized Nori SubAgent live test on a lighter eligible ChatGPT model or 6.2 Sol.
### Task 4: Nori tool / real file integration
Files: src/core/agent.js, src/server.js, src/core/chat-attachments.js, tests/provider-image-http.test.js.
- [x] RED server fixture: authorized "list image models", "generate image" via normal tool path with provider stub, no external paid API; exact bytes available in output folder/attachment download, persisted group files; no base64 surfaced; no duplicate paid dispatch or retries after uncertain; unsupported provider/error visible.
- [x] Implement concise image discovery and generation Core tool integrated with existing tool metadata, access checks, request approval policy and durable dispatch lifecycle (before provider call, uncertain on interruption); use existing attachment publication for actual file, reference/output receipt with model/provider and observed usage; no new UI panel required if existing artifact preview sufficient.
- [x] GREEN; full Node suite, 12 real Chromium suites, verify source and exact paths. No release unless explicitly requested.

## Verification result (2026-12-31)
- Final source regression: 815 total, 813 pass, 0 fail, 2 skips; 12 Chromium suites passed.
- Native ChatGPT plan test: actual GPT-6-Luna SubAgent, exactly one image dispatch, HTTP 400 subscription_sharing_unsupported_capability, zero image files. Other four text requests succeeded. No retry or provider substitution. The rejected account/model is surfaced as unsupported and blocked; no live claim for other ChatGPT models.
- OpenRouter and OpenCode native request/response contracts verified using fixtures, including reusable artifact byte readback, not paid live images.
- 8K initial schema budget preserved through lazy image capability discovery.
