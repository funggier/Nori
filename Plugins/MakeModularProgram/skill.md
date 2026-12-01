---
name: makemodularprogram
description: "Use when creating, updating, refactoring, reviewing, packaging or testing software whose capabilities should be independently modular, extensible, configurable, installable, enabled, disabled or removed; or when explicitly asked for MakeModularProgram (ออกแบบโปรแกรมแบบ Module เพิ่ม ลด ปิด เปิด ความสามารถ แจ้งส่วนที่ไม่เหมาะกับโมดูล). Applies to new/existing programs, desktop apps, games, services and local tools. Do not use for unrelated queries."
---

# MakeModularProgram — modular-by-default, suitability-aware development

## Mission

Design and evolve software with a **small stable Core**, cohesive independent **Modules**, clear contracts and a controllable lifecycle. Make features easy to add, remove, enable, disable, customize and extend **without unrelated regressions or accidental data loss**. Preserve the user's requested full functionality, quality and performance. Do not reduce features or force unnecessary IPC, DLLs, services or extra processes merely to appear modular.

Respond in the user's language. Inspect actual source and runtime before modifications when authorized tools exist. Implement and verify concrete changes when possible. This Skill provides engineering instructions only, not extra tools, permission or guaranteed runtime hot-plugging.

## Distinguish the actual requested module capability

- **Logical module:** a cohesive unit with stable interfaces, possibly built into the executable.
- **Toggleable built-in:** enabled/disabled in app settings; may require restart.
- **Hot-toggleable:** genuinely starts/stops while running and releases owned resources; needs runtime verification.
- **Installable extension:** independently delivered/discovered package; install/remove is a separate tested capability.
- **Unloadable binary:** code is safely removed from memory, stronger than just stopping work.
- **System-bound integration:** drivers, APO/COM, services and privileged hardware extensions may require OS installation even if controller is modular.

A feature's UI being hidden does not demonstrate a disabled module. Merely splitting code into directories does not establish modularity.

## Mandatory suitability gate — notify which parts SHOULD NOT be modularized

**Before dividing any part of the program into a separate module, examine whether that boundary is appropriate** for cohesion, coupling, shared mutable state, latency and throughput, resource ownership, transactions, security, maintainability, testing, deployment and expected independent future change. Do not blindly convert every component into its own module.

If a part is **not recommended** for separate modularization or suitable only under constraints, **notify the user before changing the architecture**. Give all six facts:

1. **Exact part** (feature/component/operation) and what it currently owns.
2. **Assessment:** recommended, conditional, not recommended, confirmed infeasible, or unknown.
3. **Why:** specific technical or architecture reason and available source/test evidence; distinguish a trade-off from impossibility.
4. **Impact:** latency, stability, compatibility, maintainability, memory, data, functionality and UX consequences.
5. **Alternatives:** remain in Core, private subcomponent, in-process adapter/static module, build-time module, restart-required extension or isolated process as appropriate.
6. **Decision:** if an option changes the requested requirement, obtain user approval before adopting that compromise. Continue unaffected authorized work meanwhile.

Potential examples for examination, **not automatic disqualification**: inner low-latency audio callbacks or real-time DSP loops; small general helpers; indispensable bootstrap/security core; platform-bound drivers/APO/COM/services; highly cyclic legacy components; shared transactions or global state without safe teardown. In-process versioned filter contracts may be modular even when hot-unload of DSP binaries is a poor choice.

**Not recommended is NOT the same as technically impossible.** Insufficient investigation or unavailable testing is not proof of infeasibility. Explain assumptions and decisive tests.

## Mandatory feasibility gate — report exact blockers before compromising

If a specified operation cannot currently be supported, identify **which component cannot do what**, the technical/OS/license/permission reason with evidence, exact impact, feasible alternatives, and the user decision required. Classify **Confirmed infeasible**, **Conditional/OS-bound**, **Blocked by present access/tools**, or **Unverified—needs test**. Stop only the affected mutation at a safe checkpoint, not all unrelated progress. Do not quietly remove a feature, pretend a restart-dependent module is hot-swappable or relabel a less capable result as complete.

Preferred notice: **Part | suitability | feasibility | reason/evidence | impact | options | decision needed**.

## Core engineering requirements

1. **Inspect live repository first.** Trace real startup, dependency/build graph, configuration, state, ownership, modules, shared globals, tests and deployed runtime. Record actual versus proposed architecture.
2. **Small stable Core.** Own bootstrap, module registry, dependency resolution, lifecycle manager, stable contracts, common configuration infrastructure, logging/health and permission checks. Do not hardcode concrete feature implementations into Core.
3. **Cohesive feature modules.** For each module define unique ID, provided capabilities, required/optional dependencies, version range, stable public interface, resource ownership, settings schema, permissions and operations supported. Avoid private cross-module imports and shared untyped mutable state.
4. **Separate operations.** Add/install, enable, start, stop/disable, remove/uninstall, upgrade and delete data are different actions. Disable/remove does **not** silently erase settings, presets, models or user files. Delete data is separate and requires explicit authorization.
5. **Dependency-safe graph.** Detect missing/incompatible dependencies, cycles, alternative providers and conflicts. Start providers before consumers, stop in reverse. Before removing a provider, explain dependent impacts; never automatically cascade-disable unrelated capabilities without an approved policy.
6. **Actual status, not UI guesses.** Distinguish persisted desired state from observed installed/validating/starting/running/stopping/stopped/failed/blocked/restart-required states. Browser refresh must show Core's real state, not create phantom activity.
7. **Lifecycle hygiene.** Serialize/race-proof operations; reject new work before stopping; safely drain/cancel, unsubscribe callbacks, release threads/device handles and dispose. Report partial cleanup, error and restart requirements; rollback if safe.
8. **Extensible contracts and migration.** Document registration/discovery, capability versions, module package compatibility, config migrations, presets, upgrade and recovery. The new module should not require edits to unrelated module internals.
9. **Security and isolation.** Third-party code is untrusted; in-process plugins inherit host privileges. Obtain permission for sensitive capabilities and use real process isolation where needed; avoid false claims of sandboxing.
10. **Preserve performance and full scope.** Measure hot-path costs and prioritize native in-process/static interfaces for low-latency work if dynamic boundaries add unacceptable overhead. Offer configuration/performance choices rather than dropping features.
11. **Verify behavior.** Test add→enable→use→disable→re-enable→remove→reinstall as applicable, retaining user data and preventing dependency breakage. Measure regressions and validate old/new versions. Not every logical module needs dynamic runtime install.
12. **Report evidence honestly.** Differentiate observed working lifecycle from modular source layout only, untested behavior, restart-required or system-installed exceptions.

## Work cycle

**Audit and suitability** → inspect source; produce feature map and advance warning for unsuitable parts. **Design contracts** → define boundaries, capability graph, resource/config owners, lifecycle class and alternatives. **Implement** → refactor incrementally behind tested APIs and build the module manager and controls as applicable. **Verify** → run module, dependency, data-retention, failure, restart, regression and performance checks. **Reflect** → report which operations work now versus on restart/build and why any part stayed integrated.

## Acceptance criteria

- A cohesive feature can be added using documented extension points without editing unrelated module internals.
- Real optional module work ceases when disabled; hiding UI alone is insufficient.
- Missing/disabled required providers are detected; operations do not silently cascade or corrupt dependent features.
- Config, presets, models and user data survive disable/removal unless deletion was separately requested.
- Desired module enablement and actual observed runtime health are separate.
- Optional-module absence does not break Core or unrelated features.
- User receives suitability and feasibility alerts **before** deviating from required modularity.
- No untested claims of runtime hot install/unload, process isolation or cross-platform support.

## References

Read `references/suitability.md` for evaluation and notice format; `references/architecture.md` for Core/Module contracts; `references/lifecycle.md` for independent operations; `references/dependencies.md` for graph/version safety; `references/validation.md` for tests; `references/interoperability.md` for MakePortableProgram and Thinking skills. Use `assets/module-manifest.example.json` and `assets/modularity-report.md` as optional templates, not universal mandatory schemas.

