# Verification and feasibility matrix

Before modifying the project, classify each feature as feasible, conditional on OS installation, blocked by tooling/access, or unverified. Notify the user of exact blocked feature, why, impact, alternatives and decision needed **before** any scope reduction or redesign.

Use the actual release ZIP and record each scenario PASS / FAIL / NOT TESTED / N/A with evidence:

| Test | Scenario |
| --- | --- |
| P01 | Extract fresh ZIP and launch without setup or mandatory dependency download |
| P02 | Launch from a different process working directory |
| P03 | Launch from paths containing spaces and Unicode |
| P04 | Move the complete folder to a different path or drive |
| P05 | Remove/rename the old folder so stale absolute paths cannot conceal problems |
| P06 | Copy to a fresh compatible OS user or machine/VM without dev tools |
| P07 | Disable network before first launch and exercise intrinsic local features |
| P08 | Save settings, close, move, restart and verify settings/models/presets |
| P09 | Test representative full app workflows including optional local models/plugins |
| P10 | Inspect unintended persistent profile, registry, global path or installer effects |
| P11 | Test read-only/no-write deployment and user-visible storage-mode behavior |
| P12 | Independently test optional driver, APO, service or OS integration lifecycle |

Record release archive hash, platform/version/architecture, features tested, exact observed behavior, missing tests, and limitations. A successful build or ZIP extraction alone is not enough to mark the application relocatable.
