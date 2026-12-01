# Architecture reference

Core: bootstrap, registry, versioned contracts, dependency and lifecycle coordination, shared config, diagnostics, permissions. Modules: cohesive independent capabilities with provided/required interfaces and explicit state/resource ownership. Use typed APIs, provider registrations and data/schema migrations; avoid Core importing feature internals, shared global mutations and unbounded untyped event buses.

A module may be statically linked, enabled at startup, loadable in-process or isolated into a subprocess depending on requirements. Build-time modularity is useful even without hot unload. Each module should declare its stable ID, version, compatible Core contract, required/optional capabilities, permissions, settings schema and start/stop strategy. Stable interfaces allow implementing another provider without editing consumers.

A module-manager UI should distinguish Installed, Enabled (desired), Running (actual), Blocked, Failed and Restart Required. The runtime manager is source of truth; browser refresh must not imply start/stop or manufacture state. Use per-module configuration, presets and resource cleanup. Performance-critical native audio/game loops often benefit from in-process static contracts.
