# Role Core continuity (approved 2027-01-01)
## Goal
Preserve a single ordered role conversation. Conversation speaks and acknowledges questions without guessing, Supervisor owns understanding and direct reports, Worker executes; Core owns runtime status and durable failure facts. No Conversation invocation from reports or errors. Keep 1/2/3 role configuration, do not touch live .28.
## Plan
1. Regression tests for conversation seal boundary, durable Supervisor report, next-turn context, role state, failures and no extra conversation call.
2. Extend role journal and coordinator with typed report/notice events and read-only authoritative state. Wait for sealed dialogue, preserve direct steering, avoid report-only wake loops.
3. Adapt server prompts and the existing model/tool routing: knowledge questions can be answered based on actual configured capabilities; ask Supervisor to inspect and respond when uncertain, allow real read-only work and appropriate delegation. Publish reports naturally; emit contextual failure notices with source IDs and observed errors; retain recoverable assignments rather than automatically pausing all.
4. Test both split modes, actual Thai inquiry, busy status, failed/recovered work, crash/restart, no duplicate calls and source/CI gates. Integrate standalone settings/TTS changes after independent checks, then release first checkpoint. Live Voice separately.
