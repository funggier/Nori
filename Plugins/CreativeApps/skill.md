# Creative Apps — Nori Plugin for creative and game-development software

**Purpose:** Connect Nori to the applications you actually use: **Blender, Unity, Godot, Roblox Studio, MonoGame and CLIP STUDIO PAINT**, through a portable copy of VGate 0.1.5 (MIT). The user-facing Plugin name is **Creative Apps**; the internal gateway remains VGate for compatibility with downstream tool namespaces.

## How to discover/use it

1. Search Nori Plugins for **Creative Apps**, **Blender**, **Unity**, **Godot**, **Roblox Studio**, **MonoGame**, **CLIP STUDIO PAINT** or creative/gamedev.
2. Search `nori_find_tools` directly with `pluginId: "CreativeApps"` when the Plugin ID is known. Read this guide when you need provider setup details.
3. The user must **enable Creative Apps** separately in the current SessionGroup. The Plugin defaults to Disabled. Permission defaults to **Ask Before Use**, or the user can explicitly acknowledge risk and choose **Allow All**.
4. Find relevant tools with `nori_find_tools({pluginId:"CreativeApps",query:"vgate_status"})`, `nori_find_tools({pluginId:"CreativeApps",query:"creative_set_program_location"})` or a provider/category name. The returned JSON input schema is authoritative.
5. For an actual action, use `nori_use_tool({pluginId:"CreativeApps",name:"<exact tool name>",arguments:{...}})`. The Nori Core enforces enabled/permission and one-time approval in Ask mode.
6. **Natural language path setup:** If the user says where an app executable, installation folder or project folder is, call `creative_set_program_location` through `nori_use_tool`. Example: `nori_use_tool({pluginId:"CreativeApps",name:"creative_set_program_location",arguments:{provider:"blender",location:"T:\\Programs\\Blender\\blender.exe"}})`. It validates existence and records the local hint, configures an actual provider ONLY when the gateway supports that type of path, and explicitly returns whether the bridge is still unverified. Read `references/natural-language-setup.md` for exact provider mapping.
7. Inspect **saved settings and live state** with `vgate_provider_connections`. Use `vgate_provider_discover` for the chosen editor's detected paths, bridge prerequisites, and configuration candidates.
8. For a new connection, call `vgate_provider_configure` with those fields. Use `autoDetect: true` only when discovery gives one clear candidate. In the response, `saved` describes configuration and `live.state` describes the actual bridge.
9. Use `vgate_provider_tools` with the provider ID to read its current state and ready tool schemas. Search `nori_find_tools` with the provider ID or exact namespaced name (such as `monogame__environment_status`), then call the result through `nori_use_tool`. New tools appear while the current Nori session remains open.
10. To disconnect and keep settings, call `vgate_provider_set_enabled` with `enabled: false`. To reconnect using saved settings, use `enabled: true`. Use `vgate_provider_forget` only when the user asks to erase the saved settings. Connection settings are machine-wide within this Nori installation. Updating them can refresh other enabled providers.
11. If the bridge is unavailable, report its actual state and the missing prerequisite. Use Local Computer's `local_process_lookup` to verify an editor process or a known local port. A running editor or open port is evidence about the host, while tool discovery confirms the MCP connection.

## Supported providers

- **Blender:** local MCP add-on and bridge (often port 9876); external bridge/server dependencies may be needed
- **Unity:** Unity MCP package/Editor bridge must be running, plus external `uvx` runtime
- **Godot:** Godot 4.2+ toolkit/bridge and external `npx`; select the actual Godot project
- **Roblox Studio:** installed Studio and official Studio MCP executable/launcher
- **MonoGame:** .NET SDK + MonoGame toolchain, with an allowed workspace root
- **CLIP STUDIO PAINT:** Windows-installed app and guarded native window/input helper

Provider dependencies/programs are **not bundled** into Nori. Setup is local and program-specific. The Creative Apps Plugin includes the VGate gateway's built JavaScript and its production Node dependencies but **no third-party editor application**.

## Privacy / portability / security

- Creative Apps is copied into `Plugins/CreativeApps/vendor`; the separately installed `T:\Space\Products\MCPTools\VGate` is neither launched nor changed. This Plugin uses Nori's own managed Node process.
- Portable provider templates live in `vendor/config/nori-default.json` (six disabled providers). Per-machine saved connections are in Nori `Data/Plugins/CreativeApps/provider-connections.json`; only the template is part of distributable ZIP.
- All runtime paths are derived from the active Nori folder, not the original VGate installation. **Configured external editor/project paths remain machine-specific** and may need reconfiguration after moving PCs.
- `CreativeApps` **Plugin Enabled** is separate from **Provider Connected**. Neither grants Local Computer permissions.
- Provider mutation/invocation tools can change real project files, scenes or application state under the current Windows user account. **Ask Before Use** is recommended. Allow All has substantial risks and requires explicit acknowledgement.
- Nori exposes these actions through the selected SessionGroup and its Plugin permissions. The local MCP gateway uses stdio.
- VGate upstream includes additional tunnel/credential workflows; **not included** in the Nori Plugin. Never copy VGate `local-secrets/`, `vgate.local.json`, `mcp-conf.yaml`, tunnel binary or running processes into Nori.

See `references/natural-language-setup.md`, `references/provider-connections.md`, `references/gateway-architecture.md`, and `references/vgate-upstream-readme.md` for source details. The plugin uses the upstream MIT license retained as `vendor/LICENSE`.

### Unity Editor readiness without Windows input

For an exact Unity project directory, discover creative_unity_editor_install_bridge, creative_unity_editor_status and creative_unity_editor_refresh. Install explicitly once (Editor-only source, no overwrite of different source); wait until Unity imports it and reports a live heartbeat. Refresh returns requested with requestId, not success. Poll that exact request via status until domainReloadObserved and canBuild are true or compiler error/interruption is reported. Do not Build from stale/idle status; no keyboard focus is required after initial import. Pending requests must not be replayed. This bridge complements Unity MCP and does not execute arbitrary code.
When the bridge cannot load because Unity opens a compilation-error dialog, status observes the exact project PID, native dialog text/buttons and fresh compiler diagnostics. Only a recognized Enter Safe Mode dialog receives a startup.observationId. Use creative_unity_editor_recover_startup with that ID to request Enter Safe Mode; then inspect again. Never click Ignore, Quit, or an unknown warning. Opening Safe Mode is not a successful compile. Repair the actual errors and verify the Editor bridge or a fresh compilation before starting a Build. The native action targets only this dialog, without mouse/keyboard or foreground focus. For other Windows alerts use LocalComputer inspect_window_dialog with exact HWND/PID.

### Krita native background drawing (Windows)
Use creative_krita_status/creative_krita_install_bridge for an explicit Krita install folder or bin/krita.exe. Draw original layered SVG shapes with creative_krita_draw_document (inline SVG or exact local SVG path, no external assets/scripts); use a NEW output directory/baseName. The Nori-owned job is asynchronous: poll creative_krita_job_status with the exact job ID until completed, failed, interrupted or uncertain. Cancellation targets only its owned job. Krita native projection creates PNG and layered ORA; requested KRA/PSD are exported by Krita itself, verified dimensions/layer count/digests. KRA/PSD contain editable raster layers; original vector SVG sources remain in Source. Clip Studio Paint continues to use guarded window tools and can open the exported PSD. No global mouse or keyboard input is required to draw.

### NoteScript original music and Play library
Discover creative_notescript_status, creative_notescript_catalog, creative_notescript_validate, creative_notescript_create and creative_notescript_render. Use original or user-provided notation only. Create a new Markdown file containing a fenced notescript block (tempo, time, track, sound or instrument, bar lines); first validate and choose installed IDs from catalog. Create returns the exact new .md path and SHA; render a new WAV and verify its receipt. No overwrite. The user can open NoteScript from the Nori sidebar and play the saved file using the original deterministic engine, independent of model provider. NoteScript is a music notation and deterministic audio renderer, not a programming-language interpreter, general script runner, or Python editor. Its .md projects describe notes, tracks, instruments, tempo and rhythm. The original NoteScript application and its projects remain untouched.
