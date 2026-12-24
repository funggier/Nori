# Session State Persistence

## Core owns state; UI renders projections

Nori Core is the authoritative owner of work and Session state. The browser is a replaceable projection client: it reads a Session snapshot, renders its persisted records, and sends user input. A browser refresh, tab close, SSE disconnect, or browser crash must not erase work or be interpreted as a request to stop execution.

### Durable state boundaries

- Session messages and thinking/answer records belong to the Session message store.
- Work Items belong to one Session and are stored as Durable Task records with a current `sessionId` and historical `originSessionId`.
- Activity, tool receipts, checkpoints and uncertain effects are written by Core before the UI is notified.
- Context usage and provider-native usage are stored in the Session runtime snapshot.
- Context handoff metadata and `contextHandoffCount` are stored in the Session record.
- The Session GET response is a read model assembled from these records; it is not a new in-memory copy of state.

### Refresh/reconnect flow

1. Browser selects a Session.
2. Core returns the Session record, persisted Work Items, Context Handoff count and current runtime projection.
3. UI clears only its previous visual projection and reconstructs Work Progress from the returned Work Item records.
4. Live SSE events update the projection, while the underlying Task/Session records remain the source of truth.
5. On reconnect or a new page load, the same records are read again.

### Work ownership and deletion

A Task has exactly one current owning Session. An explicit or automatic Context Handoff moves the Task ownership to its successor Session; it does not clone the Task, copy old Session messages, or replay tool actions. Deleting the source Session after a successful transfer leaves the successor-owned Task intact. Deleting the current owner Session deletes its Task records. Running work must be settled before its Session can be deleted.

Task discovery, prompt context, task-control commands, Work Progress rendering and automatic Context rollover are Session-scoped. A task in a different Session must not be silently selected or shown as the current Session's work.

### Attachment and Output ownership

- Unsubmitted Composer attachments are staged records owned by their Session. They must survive a browser refresh without being auto-submitted, and are deleted when that Session is permanently deleted.
- Attachments already referenced by saved Chat messages are durable Group-owned records. When their Session is deleted, Core archives them under `Data/Attachments/<group>--<groupId>/Archive/Attachments/<attachmentId>` so the original message can still preview or download the file.
- Generated Output is preserved under `Archive/Output/<sessionId>` when a Session is deleted and remains downloadable from the Group Output view.
- Permanent SessionGroup deletion removes every Group-owned Session and file, including staged Composer files, saved-message attachments, archived attachments and generated Output.
- Archive paths validate the Group Archive ancestors and reject symlink/junction redirection. Output downloads stream from the exact opened and identity-checked file handle rather than reopening a path after validation.

### Context handoff count

`contextHandoffCount` is persisted per Session. A successor inherits the cumulative count from its source and increments it for the new handoff. A same-Session Context compaction also increments the count. Each increment uses a stable idempotency key so a retried event does not increment twice.

### Invariants

- UI refresh never deletes state.
- UI presence is not a prerequisite for persistence.
- A Task is not visible as current work in an unrelated Session.
- A Task cannot start from a different Session without an explicit ownership transfer.
- Session deletion removes only Work Items owned by that Session.
- Handoff preserves Task identity and write-ahead effect history.
- No uncertain side effect is replayed because a browser reloaded.
