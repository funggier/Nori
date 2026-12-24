# Nori v0.45.9 — Background Runtime, Provider-Neutral Tooling and LAN Launcher

## Release summary

This release strengthens Nori Core as the owner of background execution and persistent runtime state, makes Tool Calling capability explicit per model without confusing it with broker availability or permission, and completes the provider-neutral discovery path shared by native Nori models and ChatGPT-MCP.

It also adds the editable port-8898 LAN launcher requested for the Portable package, with a safe private-config override and explicit guidance for changing the published sample password.

## Main changes

### Core-owned runtime and persistent progress

- Persist live Context snapshots in the SessionGroup/Session store before notifying connected UI clients; reconnecting UI reads the latest durable state instead of depending on a live model callback.
- Separate frequent live Context emissions from durable writes, persisting on meaningful usage/metadata changes, bounded intervals and final flush.
- Preserve provider-exposed Thinking and response milestones in the Core-owned activity journal; keep private model thinking out of ordinary Context and read-only runtime diagnostics.
- Keep execution, checkpoints and result persistence independent of the browser/SSE connection. A UI refresh or disconnect is not a Stop command.
- Add the read-only `nori_read_runtime_state` view for current Session runtime, durable Context usage, active execution and latest checkpoint without exposing private model thinking.
- Preserve same-Session continuation and safe rollover guards, including provider-native usage and explicit context-window provenance.

### Model capability and provider-neutral Tool discovery

- Add Ollama model metadata inspection through `/api/show`, including tri-state `toolsAvailable` and `visionAvailable` values and bounded metadata caching.
- Normalize Tool Calling capability to `supported`, `unsupported` or `unknown`. Only an explicit provider report of unsupported disables Tool schemas for that Chat turn; missing metadata and lookup failures remain unknown.
- Show the model capability and actual per-turn Tool setting in Conversation Activity, separate from broker availability, Plugin enablement and SessionGroup Permission.
- Add one canonical live Tool Catalog for LocalComputer, CreativeApps, WebAccess, EpiWeave and SearXNG. Native model discovery and ChatGPT-MCP discovery share the same broker catalog and exact JSON schemas.
- Keep healthy brokers discoverable when another broker is unavailable. Return per-broker availability, error and actionable remediation without treating discovery as execution permission.
- Keep ChatGPT-MCP discovery independent of the selected Nori Model's Tool Calling capability.

### Uncertain effects and resource identity

- Preserve no-replay behavior for side-effecting operations whose outcome is unknown.
- Extend hashed resource scopes to schema-confirmed CreativeApps provider settings and EpiWeave claim/hypothesis identities.
- Keep unrelated Creative Apps providers and independent EpiWeave claims operational while the matching resource remains uncertain.
- Do not infer resource identity from opaque nested VGate arguments or multi-claim batches without a stable key.

### ChatGPT-MCP Tunnel and lifecycle

- Scope Tunnel control-plane polling to the configured `main` channel and allow the startup health check to cover the initial bounded long poll.
- Make Core shutdown stop only a Tunnel instance owned by that Core installation; isolated tests and temporary app instances must not stop the user's live Tunnel.
- Centralize LAN password resolution for Status-Nori and Stop-Nori. Both can inspect the matching or sole unambiguous `Start-Nori-*.cmd` launcher without executing it or printing the password; this also supports a Port override in `Config/Local.cmd`.

### Port-8898 LAN launcher

- Include `Start-Nori-8898.cmd` in the source and Portable package. It starts the standard Nori lifecycle, uses port 8898, enables ChatGPT-MCP and exposes editable Host/password defaults.
- Load `Config/Local.cmd` after the example defaults so machine-specific settings can override Host, Port and password.
- Document that the shipped password is a public example, not a secret. Change it before using LAN on a network with other users. HTTP Basic is unencrypted; use trusted private LAN only and do not port-forward.

## Verification

- Release source is identified by the immutable Git tag `v0.45.9`; the exact commit SHA is published by the tag and linked from the GitHub Release.
- The `ci.yml` required workflow must pass on the exact release commit before the tag is created; the GitHub Release links to that run.
- Full source test suite: 544 tests, 542 passed, 0 failed, 2 skipped.
- Full installed Portable Runtime test suite: 544 tests, 542 passed, 0 failed, 2 skipped.
- PowerShell parser checks and `git diff --check`: passed.
- Context/Understanding browser UI smoke: passed, including UI reload during an active request and the visible `unknown` Model Tool Calling state separated from the user's per-turn Tool setting.
- Portable package preflight: build succeeded; Browser E2E 1/1, packaged regression 65/65, process-tree/Tunnel shutdown and relocated `Start-Nori-8898.cmd` lifecycle acceptance passed. The final tagged build also runs the Context/Tool capability UI smoke before publishing.
- Real ChatGPT-MCP connector discovery after user refresh: 193 tools across 5 brokers, 4 pages (50/50/50/43), 193 unique `pluginId:name` keys and complete schemas.
- Live installed Ollama models: all 4 models inspected advertise Tool Calling; unsupported/unknown behavior is additionally covered by provider fixtures and HTTP integration tests, not misreported as a live unsupported model.
- Resource-scoped uncertain-effect regression tests cover independent Creative Apps providers and EpiWeave claim identities.
- Portable ZIP and documentation ZIP SHA-256 values are recorded in `Nori-v0.45.9-SHA256.txt` and are verified against the published assets.

## Release assets

- `Nori-v0.45.9-Portable-Windows-x64.zip` — Windows x64 Portable package.
- `Nori-v0.45.9-document.zip` — README, license notices and documentation from the exact tagged Git tree.
- `Nori-v0.45.9-SHA256.txt` — SHA-256 checksums for both archives.

## Scope and limitations

- The previous `v0.45.8` tag and GitHub Release remain immutable.
- Installed Nori Runtime is a test installation and may be redeployed for qualification; this does not modify the previous GitHub release.
- No live local Ollama model currently installed reports `toolsAvailable=false`; the explicit unsupported and unknown branches are verified with controlled provider fixtures and HTTP-level tests.
- A sample LAN password is intentionally included in the example launcher at the user's request. It is public by design and must be replaced for real network protection.
