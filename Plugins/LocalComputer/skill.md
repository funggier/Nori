# Local Computer

**What it does:** A Nori Plugin for discovering and interacting with the computer running Nori. Use it when the user wants to **list/read files**, inspect Git repositories, inspect system hardware or processes, run a command, edit code, manage windows or automate browsers. This Plugin contains a **Skill and MCP Tools** in a unified package.

## When to use
- A user refers to a local Windows path, project, script, Git repo, terminal or running program.
- You need to verify the actual machine/repository before making statements about changes.
- You need to execute a task on the local computer with explicit permission.

## Invocation flow
1. Discover this Plugin by description.
2. Read this `skill.md` on demand.
3. Retrieve **only relevant** MCP tool metadata via Plugin registry search.
4. **Read Plugin and tool metadata without enabling execution:** tool names, descriptions, risk metadata and input schemas are discoverable even when the Plugin is disabled. Reading skill.md/metadata never grants permissions.
5. To invoke a tool, check that Local Computer is enabled for this SessionGroup. Prepare a specific request with tool name, arguments and risk information.
6. Respect the group's Tool Permission: **Ask Before Use** (default) requires explicit per-request confirmation; **Allow All** skips individual confirmation only after the user has deliberately selected it and acknowledged the risks. Every prepared ticket is short-lived and single-use, and changing access settings invalidates outstanding tickets.
7. Record success/failure faithfully. Do not claim an action succeeded without reading tool results.

## Choose a tool by task

| Request | Use |
| --- | --- |
| Identify a process by PID, local TCP/UDP port, or executable name | Search for and call `local_process_lookup` with exactly one of `pid`, `port`, or `name`. A port can have multiple bindings and owners. Set `protocol` to `tcp`, `udp`, or `both` only for a port query. |
| Inspect further after finding the owner | Use `process_details`, `process_tree`, `tcp_connections` or `udp_endpoints` with the specific PID and port. Check the returned state to distinguish a listener from a connected socket. |
| Start, stop, or restart a process | Prefer `start_process` and `terminate_process` for MCP-managed sessions. Use `process_details` before `restart_process` and pass its `creation_time` as `expected_creation_time`; PIDs can be reused. |
| Inspect a managed command | Use `session_status` and `read_process_events` on its returned session ID. A started command is not proof of a completed test or build. |
| Files, Git, and logs | Use `list_directory`, `git_status`, or `tail_file` before deciding whether to modify files or run commands. |
| Connect to a creative editor's MCP | Discover Creative Apps for its supported editors and connection setup. Use Local Computer to check the local process and port when needed. |

Chat examples include “หาโปรเซส PID 1234”, “พอร์ต 8787 ใครเปิดอยู่” and “ค้นหาชื่อ blender.exe”. Use the exact tool name and returned schema with `nori_use_tool`.

## Boundaries
- **This Plugin was copied from LConnect 1.3.2 into Nori and adapted; original LConnect files are not used at runtime and are not modified.**
- Nori does not require OpenAI Tunnel, tunnel-client, ChatGPT credentials or LConnect service to run this Plugin.
- The MCP process uses the Windows account that starts Nori. Inspectors operate on that host, and file tools follow the configured directory scope.
- The copy contains original MIT license and provenance. No secrets, `local-secrets`, tunnel settings or personal logs were copied.
- Some tools require optional OS facilities (Git, browser drivers, Windows UI automation, etc.). They report genuine failures when unavailable.
- Shell actions are included. In **Ask Before Use** they require explicit per-request confirmation; **Allow All** can invoke them without further prompts. Allow All has powerful host effects and should only be chosen consciously.
- The Agent can call these tools in Chat using the SessionGroup permission. Nori establishes the bundled MCP connection when needed and reconnects on a subsequent call if the connection closes.
