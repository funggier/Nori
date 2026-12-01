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

## Examples
- To inspect a folder, search for `list_directory` or `directory_tree`, then call with `{"path":"T:\\Space\\Projects"}`.
- To review Git, use `git_status` with the requested repository path.
- To execute a command, use `command_run` or `start_process` only when user understands the exact command and grants permission.

## Boundaries
- **This Plugin was copied from LConnect 1.3.2 into Nori and adapted; original LConnect files are not used at runtime and are not modified.**
- Nori does not require OpenAI Tunnel, tunnel-client, ChatGPT credentials or LConnect service to run this Plugin.
- Plugin code and MCP process run with the Windows account that starts Nori; this is **not an OS sandbox**. Read access and execution may be powerful. Keep the Nori API on localhost until authenticated access controls are implemented.
- The copy contains original MIT license and provenance. No secrets, `local-secrets`, tunnel settings or personal logs were copied.
- Some tools require optional OS facilities (Git, browser drivers, Windows UI automation, etc.). They report genuine failures when unavailable.
- Shell actions are included. In **Ask Before Use** they require explicit per-request confirmation; **Allow All** can invoke them without further prompts. Allow All has powerful host effects and should only be chosen consciously.
- The model does **not yet automatically invoke** Local Computer in Nori chat; manual tool controls are available first. Future agent tool-calling will use the same authorization policy.
