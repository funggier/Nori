# Session UI State Persistence Audit — Revision 300

Date: 2026-12-24
Repository baseline inspected: `4a9435dd0dcdf640baaba66ce64f6e6045ec4740` (`main`, v0.45.10 source baseline)
Scope: data and status rendered by the Nori web UI, with emphasis on browser refresh and active Chat recovery.

## Authoritative state map

| UI surface | Authoritative owner / storage | Refresh recovery |
|---|---|---|
| SessionGroup names, goals and settings | Core Group storage and `workspace.json` | Group/session APIs |
| Session title, status, provider/model, Context settings, handoff count and latest Context snapshots | Core Session storage, `session.json` | Session and Context APIs |
| User/assistant transcript, final answers and saved thinking | `messages.jsonl` | Paged Messages API |
| Provider Thinking streamed before completion | Session Activity journal, `agent-events.jsonl`, in bounded chunks | Activity history API |
| Tool proposals/results and action receipts | Session Activity journal plus OngoingUnderstanding effect journal / durable Work ledger | Activity, Understanding and Work APIs |
| Work Progress, stage/checkpoint state and unresolved action evidence | Durable Work ledger | Session API returns `workItems`; the UI rebuilds progress panels |
| Context Usage | `session.json.lastContext` and `session.json.lastUsage`; active Chat is the live source while running | Context API returns live/native usage; snapshots are persisted at a bounded rate and flushed at turn completion |
| Understanding Analysis/Core and prior state | OngoingUnderstanding lifecycle record and revision history | Lifecycle API; sidebar reloads from Core |
| Active Chat/Ticket and pending approval | Durable Chat Ticket plus live Core execution/approval owner | Pending Chat API reattaches the browser to the active attempt while the Core process remains alive |
| Attachments already uploaded/staged to the Session | Session-scoped attachment store | Attachment references are included in messages and Work outputs |

## Gaps found and changes made

1. **Transient status milestones were sent to the browser but not all were journaled.** Examples included Agent steps, provider retries, workflow notices, evidence checks, Context pressure and suspension/checkpoint notices.
   - Added `src/core/session-display-events.js` as a small allowlist adapter.
   - The Chat event handler records those selected milestones to the existing Session Activity journal before forwarding the original SSE event.
   - The Activity timeline now labels these event types and displays their bounded summary after reload.
   - Raw token deltas, live Thinking deltas, live Context snapshots and approval payloads are deliberately not duplicated by this adapter; their existing owners remain authoritative.

2. **The selected Group/Session was not restored explicitly.** A refresh could select the most recently updated Session rather than the Session the operator had open, making older work appear to have disappeared.
   - The current Group/Session selection is now kept in per-tab `sessionStorage`.
   - On refresh, the stored IDs are validated against Core's current Group and Session lists; deleted or invalid IDs safely fall back to an existing selection.
   - This is navigation state only; Core storage remains authoritative for actual work.

3. **Unsent composer text was not restored.**
   - Text drafts are now saved per Group/Session in per-tab `sessionStorage`.
   - Sending clears the saved draft; failed submissions restore it.
   - This does not persist unsubmitted browser File objects. Attachments must already be uploaded/staged to Core to survive refresh.

## Additional gap found and fixed after Revision 300 checkpoint

4. **Files shown in the composer existed only as browser File objects until the user pressed Send.** Refresh could therefore remove an already selected file even when the text draft survived.
   - The composer now stages each selected file immediately into the Session-scoped Core attachment store. Staging does not submit a Chat request or invoke the model.
   - Added `GET /api/groups/:gid/sessions/:sid/attachments` to return only staged attachments that are not already referenced by a saved message. The list is derived from Core attachment metadata and message references, not browser state.
   - Session reload restores staged attachments into the composer using durable attachment IDs; sending reuses the staged upload instead of uploading it a second time.
   - Removing a restored staged file deletes the Core staging record through the existing guarded delete endpoint. Files already referenced by a message are excluded and cannot be removed as drafts.
   - Upload races are coalesced per composer entry so pressing Send while staging is still in progress does not create duplicate uploads.
   - API tests verify staged-list visibility, exclusion after message commit, and Session isolation. Browser smoke verifies file selection, Core staging, page refresh restoration, and removal.

## Intentional transient UI state

- Toasts, open dialogs, hover/focus, current scroll position and live pointer/resize gestures are presentation state, not work records.
- Streaming tokens are live deltas. The Core persists committed assistant messages and, where enabled, explicit response milestones. It does not write every token as a separate permanent message.
- A pending approval is rehydrated from the running Core process. A Core restart is a different failure boundary: active execution is reconciled/interrupted rather than silently replayed. This audit does not claim that an in-flight approval waiter survives a Core process restart.
- Per-tab selection and composer drafts survive page refresh in the same tab, not a new browser session or a different device.

## Verification

- New unit tests cover the allowlisted event projection, bounded summaries, exclusion of raw paths/secrets/tokens, and Activity journal readback after recreating the Store.
- Existing Context/Runtime state tests pass.
- Browser smoke test covers active Ticket recovery without a second model call, Work Progress and evidence recovery, Activity event restoration, selection of an older Session despite a newer unrelated Session, and composer draft restoration after refresh.
- The full `node --test` suite was started separately; its final process result is recorded in the Revision 300 checkpoint.

## Remaining audit boundaries

- Browser file-picker selections that have not yet been uploaded are not durable.
- In-flight approval waiters are process-local; browser refresh is supported while Core remains running, but Core restart uses the existing interruption/reconciliation policy.
- Cross-tab and cross-device synchronization of the current UI selection/draft is intentionally not implemented.
- No production Runtime, release tag or v0.45.10 baseline was modified as part of this source audit.

## Revision 302 — UI field inventory and ownership classification

Inspection scope: all static element IDs in `web/index.html`, browser storage references in `web/`, the Session load/refresh flow in `web/app.js`, Activity layout/history in `web/chat-activity.js`, and the relevant Core API routes.

### Visible UI inventory

| Surface / representative IDs | Data shown or edited | Classification | Recovery / persistence |
|---|---|---|---|
| SessionGroup sidebar: `groups`, `crumbGroup`, `workspaceMenu` | Group names, Group selection, Session list and deletion | Durable domain data + navigation selection | Core Group/Session APIs; selected Group/Session in `nori.currentView` per-tab sessionStorage |
| Chat transcript: `messages`, `loadOlderMessages` | User/assistant messages, final answer, saved model thinking, message attachments | Durable conversation data | Core paged Messages API and message/attachment records |
| Composer: `messageInput`, `composerAttachments`, `attachmentPicker` | Unsent text and staged files | Draft state (per-tab) + Core-staged attachment records | Text in per-Session sessionStorage; files in Session attachment store; no auto-submit on restore |
| Send/Stop/Pause and connection: `sendBtn`, `pauseBtn`, `connection` | Current execution state, connectivity, current Chat attempt | Durable Ticket + live process state | Pending Chat/Ticket API and live Core process; connection indicator is recomputed |
| Context indicators: `contextUsage`, `contextHandoffCount` | Prompt/context usage, Understanding usage and handoff count | Durable Session snapshots + live provider telemetry | Session/Context APIs; active usage is refreshed while running |
| Activity pane: `activityEntries`, `activityNotices`, `activityThinkingHistory`, `activityPrompts` | Tool/action history, milestone timeline, saved thinking, current approval prompt | Durable Activity/Work/Ticket data plus process-local approval waiter | Activity history, message history, Work and pending Chat APIs; approval controls reattach only while Core process remains alive |
| Understanding sidebar: `currentAnalysis`, `previousAnalysisContent`, `understandingCore`, `understandingEffects`, `understandingRecovery` | Current/prior Analysis, Core, effects and recovery | Durable OngoingUnderstanding lifecycle and revision records | Understanding lifecycle/history APIs |
| Global Memory: `globalMemory` | Global profile/preferences | Durable Core profile memory | Global Memory APIs |
| Plugins and Settings: `pluginsBtn`, `settingsBtn` | Provider settings, plugin catalog/access, Group policy, runtime/configuration controls | Durable configuration or live capability projection | Provider/Plugin/Workspace/Settings APIs; re-fetch from Core on open/refresh |
| Dialogs, toasts and navigation affordances: `dialog`, `toast`, sidebar open/close | Temporary forms, notifications, hover/focus and open/closed presentation | Transient presentation state | Recreated as needed; not work records |

### Browser-owned state found

- `nori.currentView`: selected Group/Session in per-tab `sessionStorage`. IDs are checked against live Core lists; a deleted/invalid selection falls back to a valid Session.
- `nori.composerDraft.<group>.<session>`: unsent composer text in per-tab `sessionStorage`. It is not submitted during restore.
- `nori.runningChat`: active Chat request locator in per-tab `sessionStorage`; it is only a recovery pointer. Ticket/Core remains authoritative.
- `nori.chatLayout`: Activity pane visibility and width in `localStorage`; this is a display preference, not work state.
- ChatGPT account-sharing notice acknowledgement: a localStorage flag suppresses a repeated informational notice; it does not contain account data or execution state.

### Intentionally not durable

- Toast visibility/timer, modal open state and unsaved dialog form controls, hover/focus, live drag/resize gesture, and current scroll/follow-latest position.
- Mobile pane selection and expanded/collapsed SessionGroup navigation are currently view-only state.
- Live token/Thinking deltas and live Context telemetry are not duplicated as permanent records; committed messages, Activity milestones and bounded Session snapshots own the durable history.
- The current Chat approval waiter remains tied to the live Core process; after Core restart the established interruption/reconciliation path applies.

### Follow-up verification priorities

1. Add explicit browser assertions for per-Session draft isolation and deleted-Session fallback (the current smoke already verifies selected older Session restoration, draft restoration, staged attachment restoration/removal, active Ticket recovery and no duplicate model call).
2. Exercise staged attachment interruption/failure, corrupt or expired metadata, Session deletion and retry; confirm cleanup never deletes message-referenced files.
3. Audit abandoned staged-file cleanup policy and ensure it is bounded without deleting referenced attachments.
4. Decide whether view-only preferences (mobile pane, expanded Group list, scroll position) need persistence. They must not be conflated with durable work state.
5. Test browser refresh and Core restart as separate boundaries for pending approval and active execution.
6. Establish a top-level allowlisted test runner to avoid nested `node --test` recursion before claiming a full-suite result.

### Revision 302 verification

- Focused regression command: 7 test files, 21 tests passed, 0 failed.
- Browser persistence smoke: exit 0; selected older Session, unsent draft, Activity milestone, Work Progress, evidence outcome, active Ticket without a second model call, staged attachment restoration/removal and Context handoff count all verified.
- Expanded browser smoke: exit 0; additionally verified draft isolation between Sessions and safe fallback to the surviving Session after deleting the selected Session.
- Added an API regression assertion that a rejected oversized upload does not appear in the staged-attachment list.
- This is targeted verification, not a full-suite pass.

## Revision 312 — Group Output path and symlink security review

- Added an end-to-end regression for Group Output listing and download behavior with a regular file, a file symlink and a directory junction pointing outside the owning Output tree; it also tests a Group `Archive` parent junction targeting an outside folder.
- The listing must expose only regular files physically contained by the Output root; symlink entries and their targets are not traversed.
- The download endpoint rejects a direct file symlink, traversal through a directory junction, and parent-directory traversal. A regular sibling file remains downloadable.
- Additional hardening validates the `Group/Archive` parent before listing, download, or any Session-deletion archive move. Session deletion now fails closed before tombstoning when the Archive parent is a junction, leaving the live Session intact. Archive mutations use the validated `Archive/Attachments` and `Archive/Output` directories.
- On the current Windows test host, file symlink and directory junction creation succeeded; the security regression ran (not skipped) and passed. The Archive-parent junction was rejected for listing and archived download, and Session deletion returned 403 before moving the live Session.
- Focused `node --test tests/chat-attachments.test.js`: 5 passed, 0 failed, 0 skipped.
- Full `npm test` after Archive-parent hardening: 548 total, 546 passed, 0 failed, 2 skipped; duration about 25.31 seconds.
- Group Archive browser smoke after the hardening: exit 0; all 10 UI checks passed, including archive attachment preview/download, live and archived Output listing/download with byte verification, Group-switch reset and second-Group isolation.

### Mixed-diff ownership review

- `src/server.js`: all current uncommitted hunks map to the Group Archive/Output API routes and the allowlisted Session Activity milestone journal integration. No unrelated change was identified in this file's current diff.
- `web/app.js`: all current uncommitted hunks map to the selected Group/Session restoration, per-Session composer draft persistence, Group Archive/Output panels, and Core-staged attachment restoration. No unrelated change was identified in this file's current diff.
- This is a scope classification against the current HEAD diff, not proof of authorship or a claim that every historical line in the files belongs to this feature.
- The review found that validating only the final Archive subdirectory did not validate its `Archive` parent. `archiveDir` now validates both levels, Output listing/download route through it, archive move/restore paths use it, and Session deletion preflights both archive kinds before moving the Session.
- No commit, push, tag, release or Runtime deployment was performed.

### Revision 313 — Archive ancestor hardening follow-up

- `archiveDir` now checks both `Group/Archive` and the requested `Attachments` or `Output` directory with `lstat`-based directory validation; creation is non-recursive after validating the parent.
- Group Output listing and archived downloads resolve the archive root through this validator.
- Session deletion preflights both archive destinations before creating a tombstone or moving the Session. A hostile Archive junction returns 403 while leaving the Session directory untouched.
- Recovery and finalization route archive destinations through the same validated helper rather than constructing raw paths.
- Focused attachment tests: 5 passed, 0 failed, 0 skipped. Full `npm test`: 548 total, 546 passed, 0 failed, 2 skipped. Group Archive browser smoke: 10/10 passed. Syntax and diff checks passed.

### Revision 315 — Output download open-handle race hardening

- Group Output download no longer validates a pathname and then reopens it through `createReadStream(path)`. It captures the validated file identity (`dev` + `ino` using BigInt stats), opens a `FileHandle`, verifies the opened handle has the same identity, and rechecks the path/realpath before sending headers.
- The response is streamed from that already-validated handle; the handle is closed in `finally`, including HEAD requests, client disconnects and stream errors. If the path is replaced between validation and open, the request fails closed with HTTP 403 and does not stream replacement bytes.
- Added a deterministic regression that swaps the validated file immediately before `fsp.open`; the replacement is rejected, and the original file remains downloadable after restoration.
- `process-knowledge-observer.test.js` now creates both fixture roots under the OS temporary directory instead of the repository root. This prevents interrupted tests from leaving `f-<uuid>` / `i-<uuid>` SQLite directories as untracked repository content.
- A leftover `f-bafcab9c-c38c-469c-8724-a6cec68ffb80` directory was identified as the process-observer synthetic fixture (one synthetic process observation, no learning records, and no live process reference) and removed after verifying its identity.
- Focused attachment tests: 5 passed, 0 failed, 0 skipped. Process observer tests: 8 passed, 0 failed, 0 skipped. Group Archive browser smoke: all 10 checks passed. Full `npm test`: 548 total, 546 passed, 0 failed, 2 skipped. JavaScript syntax and `git diff --check` passed.

### Revision 316 — Windows post-open rename race qualification

- A direct Windows host probe confirmed that Node's read-only FileHandle remains attached to the original file after another process renames its pathname and creates a replacement at the old path. The open handle read the original bytes while a fresh path read returned replacement bytes.
- Added an endpoint-level regression that replaces the Group Output pathname from the opened handle's createReadStream hook. This places the rename after readOutput has completed its final path/realpath/identity checks and immediately before streaming.
- The regression confirms the response remains HTTP 200 and contains the original opened-handle bytes, never the replacement path's bytes. This verifies that the response is bound to the validated handle even when Windows permits post-open rename.
- Focused node --test tests/chat-attachments.test.js: 6 passed, 0 failed, 0 skipped.
- Full npm test: 549 tests, 547 passed, 0 failed, 2 skipped; duration about 25.45 seconds.
- Scope boundary: this closes pathname replacement after handle validation. It does not claim protection against a hostile same-user process modifying the contents of the already-open file through another writable handle while streaming. Node's ordinary fs.open(path, 'r') does not provide a portable exclusive share-mode/immutable snapshot guarantee. Treat hostile same-user concurrent content mutation as outside the current threat model unless a future requirement justifies a separate immutable-snapshot design.
- No release tag, push, or Runtime deployment was changed.

