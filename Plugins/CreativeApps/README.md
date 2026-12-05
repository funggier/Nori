# Creative Apps — Nori Plugin (VGate-based)

Display name: **Creative Apps**. Source: a **copied MIT-licensed VGate 0.1.5 runtime** at `T:\\Space\\Products\\MCPTools\\VGate`; the original installation is not modified or launched at Runtime. Runtime uses internal `Plugins/CreativeApps/vendor/` and the Node.js executable included in Nori's portable distribution.

MCP Gateway: Blender, Unity, Godot, Roblox Studio, MonoGame and CLIP STUDIO PAINT. All six providers are disabled in packaged default config. Runtime requires each editor's own MCP integration/bridge, and external optional tools (`uvx`, `npx`, .NET) as needed. The Plugin does not install any of these applications.

**Natural language setup is supported.** Tell Nori directly in Chat where an app executable/folder or project folder is. Nori discovers Creative Apps via `skill.md`, searches `creative_set_program_location`, and asks for approval according to the SessionGroup's Plugin Permission. Valid paths are saved machine-locally under `Data/Plugins/CreativeApps/locations.json`; VGate settings go under `Data/Plugins/CreativeApps/provider-connections.json`. Supported paths configure the gateway, while others remain saved installation hints until their editor MCP bridge is configured. See `references/natural-language-setup.md`.

The gateway is a child process started only when metadata/Tools are requested (not merely because the Nori Core starts). The Plugin itself defaults to Disabled in every SessionGroup. Tool Metadata is readable even when disabled. Executing any tool requires the Plugin enabled and Group permission: Ask Before Use (default), or Allow All after acknowledgement.

No OpenAI tunnel, VGate credentials, original VGate machine config or prior user connections are copied. The gateway and its provider settings belong to the Nori installation.


## จัดการ MCP จากแชท

ถามสถานะหรือให้ค้นการติดตั้งก่อนเลือกเชื่อมต่อ เมื่อ Gateway รายงานว่า bridge พร้อม เครื่องมือของโปรแกรมจะเข้าแค็ตตาล็อกทันที ถอดการเชื่อมต่อแล้วเก็บค่าไว้ได้ด้วย `vgate_provider_set_enabled` และตั้งกลับเป็น `true` เพื่อเชื่อมใหม่ ใช้ `vgate_provider_forget` เมื่อต้องการล้างค่าที่บันทึก

ตัวอย่างคำสั่ง “เช็ก MCP ของ Blender”, “เชื่อม Godot กับโปรเจกต์นี้” และ “ถอด MonoGame MCP ไว้ก่อน เก็บค่าเดิม”
