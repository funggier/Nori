# Modular acceptance tests

Preflight: record every proposed module's suitability (recommended/conditional/not recommended/blocked/unknown), technical evidence, impact, alternative and approval before any compromising architecture change.

Test and record PASS/FAIL/NOT TESTED/N/A with evidence:

- M01 Core starts when optional module absent.
- M02 New module registered through documented extension point without unrelated code edits.
- M03 Enabling and disabling genuinely starts and stops work.
- M04 Disable during active work safely drains/cancels and frees resources.
- M05 Re-enable does not duplicate callbacks or workers.
- M06 Remove preserves settings/models/presets; reinstate via reinstall.
- M07 Dependency provider disable cannot silently break active consumers.
- M08 Missing, incompatible, duplicate and cyclic dependencies are diagnosed.
- M09 Startup failure releases resources and reports error without false healthy state.
- M10 Restart restores desired state but reports actual readiness.
- M11 Migration/upgrade has compatibility and recovery checks.
- M12 Compare important latency/throughput/memory metrics before and after modularization.
- M13 Permissions reject unsafe third-party modules.
- M14 UI/API status reflects actual module manager state across refresh.

Successful compilation is not runtime proof. Report which transitions require restart/build, plus unsuitable/OS-bound parts and evidence. Classification: Verified modular lifecycle, Structure-only/unverified, Conditional, Partial or Blocked.
