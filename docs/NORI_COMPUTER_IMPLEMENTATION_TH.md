# NoriComputer Implementation Plan

> **For agentic workers:** Use native execution task-by-task with test-first gates. Steps use checkboxes.

**Goal:** Add a real Group browser inspector, human takeover and safe return without new browser instance.
**Architecture:** Core lease controller serializes WebAccess operations; existing browser adapter implements operator frame and bounded input. Existing server group APIs and workspace inspector surface provide UI.
**Tech Stack:** Node.js 24 ES modules, Playwright Chromium, vanilla DOM, node:test.
**Spec:** docs/NORI_COMPUTER_TH.md

## Global constraints
- Keep group scope, existing broker Ask/Allow and public egress guard; no direct desktop, VM, RemoteComputer or CDP exposure.
- UI frame only to authenticated Nori operator; no durable frame/text credentials, screens or logs; no extra model inference.
- Core owns stop/group delete, UI closing not stopping.

## Tasks
1. Controller + test. Create src/core/nori-computer.js and tests/nori-computer.test.js. Test actual queue and epochs with controlled adapter: delayed model operation completes, queued/stale tickets rejected, human exclusive token group-bound, stale token after takeover/return, frames coalesced, closeGroup/closeAll force release. RED then GREEN.
2. Browser adapter + live test. Extend Plugins/WebAccess/vendor/browser.mjs with operatorStatus, operatorStart, operatorFrame, operatorInput; reuse `start(groupId)` and exact tab. Test bounded coordinates/key/type URL validation, real browser screenshot and navigation; local/private destinations continue blocked. RED then GREEN.
3. Broker/server. Modify src/core/web-tools.js, src/server.js: create controller, bind browser ticket epoch at prepare/dispatch; Group API GET status/frame POST takeover/return/input/close, authenticated/cross-site/no-store, enabled Group validation. Test tests/nori-computer-http.test.js and existing WebAccess tests; native + MCP use same broker; ensure every close path delegates.
4. UI. New web/nori-computer-ui.js, web/app.js Group menu/nav and disposal, style responsive inspector. Test live-workspace navigation compatibility and live-nori-computer-ui-smoke.mjs: open, compare frame, take control, click/keyboard, return, close/reopen retains lease and tab, group switch isolation, no frame polling after inspector closes.
5. Qualify release. Run focused tests, full source, live bundled Chromium, update notes/version, package actual relocated nested Stop and browser ownership proof, exact source parity/CI, no private data, immutable tag, publish and verify latest. Then only short user-approved practical benchmark.
