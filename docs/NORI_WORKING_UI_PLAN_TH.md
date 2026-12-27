# NoriWorking and independent navigation Implementation Plan

**Goal:** Independent resizable NoriWorking/Cortex docks, header-only close, view navigation during admitted model work.
**Architecture:** Existing Activity DOM and history controller become a shell sibling; app retains provider/Session state separately from view. Existing nonmodal inspector remains. Real Core ticket is admission authority, not arrival of SSE start.
**Tech Stack:** JS/HTML/CSS, Node24, Chromium Playwright.
**Spec:** docs/NORI_WORKING_UI_DESIGN_TH.md

## Global constraints
No new core model calls; no duplicated event history; no stop or replay on navigation; preserve permission/approval and legacy single-active admission. Keep v0.47.6 immutable; no actual installation changes.

## Review focus
- Wide docks independent, collapse at narrow viewport, preserve usable chat and both resize preferences; test geometry, toggle, resize, X and mobile.
- Exact scoped/legacy ticket identity: start delayed before SSE and admitted while model runs; navigate to other group/session, reopen, complete once.
- Existing menus and approvals remain accessible; test actual headless browser and previous navigation/session/control regressions.
- Read-only surfaces no duplicate Close; save forms keep save button.
- Events and UI history must survive closing/reload and remain isolated to selected session.

## Task 1: UI docking
- [ ] Write browser smoke with top bar order, full-height sibling, independently toggled/resized NoriWorking and Cortex, actual persistent event, close ×, no footer Close, mobile.
- [ ] Run RED; expected topbar button missing or old activity hidden by Cortex.
- [ ] Modify web/index.html, web/chat-activity.js, web/app.js, web/style.css: stable activity IDs; full-height panel; width in px 300–760; migrate preference; independently open/close; narrow breakpoint 1459, mobile overlay 780; footer only if save exists. Activity shortcut opens panel; no Cortex close in desktop. Keep focus/ARIA/keyboard.
- [ ] Run new smoke and existing workspace navigation, model-round UI, group workspace and scoped session tests.

## Task 2: Navigation during work
- [ ] Test admitted but delayed initial response, legacy and scoped actual model gate, group/session navigation and menus; no duplicate run, correct return/restore.
- [ ] RED: legacy detach currently blocked; prior-to-SSE admission blocked by missing chatAttemptId.
- [ ] Make detachChatView async, query exact running ticket when no SSE start yet; allow legacy view detach (not execution parallelism), retain file staging until admitted and scope ticket restoration, fence stale requests; do not cancel model. Existing stop/pause/input control actions stay scoped.
- [ ] GREEN: targeted real UI and full npm test; verify no stale continuation on navigation, no errors. Diff review.

## Task 3: provider/model scheduler identity
- [x] RED: same-model duplicate generation consumed both slots despite available different model.
- [x] Pass canonical provider and adapter model name into scheduler; queue same identity, report blocking reason, preserve global/group/pool capacities; focused GREEN.
- [ ] Verify real Browser other-model completion while original gate holds and full source/relocated tests.

## Task 4: unified telemetry cards
- [x] RED: Analysis card omitted observed Input/Output/Cached/Reasoning and duplicated footer.
- [x] Render existing measured fields in phase cards, remove duplicate footer; retain author/model + total duration. Live and reload GREEN.
- [ ] Final UI regressions, full source, Portable relocation, exact CI and immutable release.
