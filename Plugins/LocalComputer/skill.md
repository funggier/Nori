# Local Computer

Use `nori_find_tools` directly with `pluginId: "LocalComputer"` and the task or exact tool name as `query`. The first search returns the live catalog. Reading this document is optional. Request an exact schema for unfamiliar arguments. Discovery does not change SessionGroup permissions.

| Task | Tools |
| --- | --- |
| Locate and read files or folders | `list_directory`, `directory_tree`, `search_files` for names, `search_text` for contents, `read_text_file` |
| Create or change | `create_directory`, `write_file`, `edit_file`, `copy_path`, `move_file`, `delete_path`. Use exact paths. Directory copy or nonempty directory deletion requires `recursive: true`. Deletion is permanent. |
| Analyze files or packages | `get_file_info`, `file_hash`, `directory_manifest`, `compare_directories`, `structured_data_inspect`, `package_inspect`, `project_info` |
| Inspect the host | `system_info`, `cpu_info`, `memory_info`, `disk_info`, `storage_health`, `gpu_info`, `list_services`, `local_process_lookup` |
| Diagnose networking | `network_interfaces`, `dns_lookup`, `ping_host`, `port_test`, `port_owner`, `tcp_connections`, `udp_endpoints` |
| Control the Windows desktop | `desktop_state`, `list_windows`, `get_window`, `focus_window`, `move_window`, `resize_window`, `key_press`, `key_combo`, `type_text`, `mouse_move`, `mouse_click`, `mouse_scroll`, `mouse_drag` |
| Control a configured Linux or Unix host | `ssh_list_targets`, `ssh_run`, `ssh_transfer_file` |

Use current HWND/PID and virtual-desktop coordinates for input. Prefer guarded clicks and drags. A successful input result confirms what Windows accepted. Inspect the destination window or application to confirm the intended effect.

For managed local processes, call `session_status` and `read_process_events` with the returned session ID. A started process does not prove completion. After a mutation timeout or partial failure, inspect current state before retrying. Follow the configured SessionGroup Ask/Allow permission and any OS limitations. SSH connects only to configured targets and requires a verified host key.

LocalComputer is Nori's portable adaptation of LConnect 1.3.2. It runs on the Nori host using its OS account. The bundled copy does not depend on a running LConnect service.
