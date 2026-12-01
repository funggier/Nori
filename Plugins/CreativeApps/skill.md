# Creative Apps — Nori Plugin for creative and game-development software

**Purpose:** Connect Nori to the applications you actually use: **Blender, Unity, Godot, Roblox Studio, MonoGame and CLIP STUDIO PAINT**, through a portable copy of VGate 0.1.5 (MIT). The user-facing Plugin name is **Creative Apps**; the internal gateway remains VGate for compatibility with downstream tool namespaces.

## How to discover/use it

1. Search Nori Plugins for **Creative Apps**, **Blender**, **Unity**, **Godot**, **Roblox Studio**, **MonoGame**, **CLIP STUDIO PAINT** or creative/gamedev.
2. Read this `skill.md` to understand the gateway. You may inspect metadata without executing the Plugin.
3. The user must **enable Creative Apps** separately in the current SessionGroup. The Plugin defaults to Disabled. Permission defaults to **Ask Before Use**, or the user can explicitly acknowledge risk and choose **Allow All**.
4. Find relevant tools with `nori_find_tools({pluginId:"CreativeApps",query:"vgate_status"})`, `nori_find_tools({pluginId:"CreativeApps",query:"creative_set_program_location"})` or a provider/category name. The returned JSON input schema is authoritative.
5. For an actual action, use `nori_use_tool({pluginId:"CreativeApps",name:"<exact tool name>",arguments:{...}})`. The Nori Core enforces enabled/permission and one-time approval in Ask mode.
6. **Natural language path setup:** If the user says where an app executable, installation folder or project folder is, call `creative_set_program_location` through `nori_use_tool`. Example: `nori_use_tool({pluginId:"CreativeApps",name:"creative_set_program_location",arguments:{provider:"blender",location:"T:\\Programs\\Blender\\blender.exe"}})`. It validates existence and records the local hint, configures an actual provider ONLY when the gateway supports that type of path, and explicitly returns whether the bridge is still unverified. Read `references/natural-language-setup.md` for exact provider mapping.
7. Check `vgate_status` / `vgate_list_providers` / `vgate_provider_connections` before using an application. Providers are **not enabled by default**. Do not assert an editor or bridge is connected until VGate reports it is ready.
8. Use `vgate_provider_discover` to inspect known installations; use `vgate_provider_configure` with the discovered/validated fields to connect a provider only after the user deliberately requests or approves it. Never guess executable/project paths.
9. Refresh discovery with `vgate_refresh` after updating a provider. Namespaced tools such as `godot__...` or `blender__...` appear as their providers become ready; `vgate_provider_invoke` may call an allowed newly connected provider before the tool catalog refreshes.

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
- Nori only exposes its loopback API in this version, and has no remote authentication/OS sandbox. Do not expose it to LAN/Internet.
- VGate upstream includes additional tunnel/credential workflows; **not included** in the Nori Plugin. Never copy VGate `local-secrets/`, `vgate.local.json`, `mcp-conf.yaml`, tunnel binary or running processes into Nori.

See `references/natural-language-setup.md`, `references/provider-connections.md`, `references/gateway-architecture.md`, and `references/vgate-upstream-readme.md` for source details. The plugin uses the upstream MIT license retained as `vendor/LICENSE`.
