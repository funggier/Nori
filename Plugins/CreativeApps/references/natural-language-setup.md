# Creative Apps: Configure by telling Nori a program/project location

You can give Nori a natural-language instruction directly in Chat, no separate path form required. Open SessionGroup → Plugins → Creative Apps → Enable, then use Ask Before Use (default) or Allow All.

Examples:
- "Blender ของผมอยู่ที่ T:\\Space\\Products\\Blender\\blender.exe ช่วยบันทึกพาธนี้"
- "โปรเจกต์ Godot อยู่ที่ T:\\Games\\VillageProject ช่วยเชื่อม Creative Apps" (folder must contain `project.godot`)
- "CLIP STUDIO PAINT อยู่ที่ C:\\Program Files\\CELSYS\\CLIP STUDIO 1.5\\CLIPStudioPaint.exe"
- "โปรเจกต์ MonoGame อยู่ที่ T:\\Space\\Projects\\Games\\Demo และอยากให้ใช้โฟลเดอร์นี้" (use purpose=`project`)
- "Unity อยู่ที่ T:\\Programs\\Unity\\Editor\\Unity.exe" (saved as installation location; Unity MCP bridge must be configured separately)

Workflow:
1. AI calls `nori_find_plugins` (look for CreativeApps) and `nori_read_skill({pluginId:'CreativeApps'})`
2. AI calls `nori_find_tools({pluginId:'CreativeApps',query:'creative_set_program_location'})` and receives exact schema
3. AI calls `nori_use_tool({pluginId:'CreativeApps',name:'creative_set_program_location',arguments:{provider:'godot',location:'T:\\Games\\VillageProject',purpose:'project'}})`
4. Core checks SessionGroup Enabled/Permission and asks for approval when configured; checks the actual path on Windows; stores machine-local hint under `Data/Plugins/CreativeApps/locations.json`
5. For supported paths, VGate `vgate_provider_configure` is invoked, but this only confirms connector configuration, **not editor availability**. Check `vgate_status` or `vgate_provider_connections` before claiming live connection

Provider path mapping and limitations:
- **Godot**: absolute existing folder containing `project.godot` → `projectPath` in VGate. Godot toolkit/MCP bridge still required
- **MonoGame**: existing workspace/project folder with `purpose:'project'` → `allowedRoot` in VGate. .NET/MonoGame still required
- **CLIP STUDIO PAINT**: validated `CLIPStudioPaint.exe` (or its containing folder) → `executablePath` in VGate
- **Blender**: Blender.exe or folder is only a saved hint; the Blender MCP add-on must be active on a configured loopback host/port
- **Unity**: Unity.exe or folder is only a saved hint; installed Unity MCP Editor bridge must detect an open Editor project
- **Roblox Studio**: RobloxStudio executable or folder is a saved hint; Roblox Studio MCP launcher must independently detect a live Studio installation

Never claim a saved executable path alone makes the MCP bridge ready. Ask for the actual **project folder** or bridge endpoint when required. Do not guess missing paths or execute the selected application just to validate a path. Path data is **machine-wide** (within Nori's local Data folder), while execution permission is **per SessionGroup**. On a different PC, paths might need updating.
