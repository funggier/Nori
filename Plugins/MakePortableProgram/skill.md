---
name: makeportableprogram
description: Apply when designing, developing, updating, packaging, releasing or testing software as Portable and Relocatable, including moving a program folder to another drive/computer, offline self-contained runtimes, models, plugins, cache, and platform limitations. Trigger on MakePortableProgram or requests about portable application architecture and relocation (ทำโปรแกรม portable relocatable ย้ายโฟลเดอร์ได้ ไม่ต้องติดตั้ง).
---

# MakePortableProgram

## Mission

Build and improve production-quality programs using **portable and relocatable by default** as an explicit acceptance requirement. Preserve the features that the user requested, even on constrained hardware: use configuration, presets and modular design rather than silently dropping functionality. Respond in the user's language. Where authorized tools exist, inspect live repository state, implement, test and report findings; do not stop at a plan if actual work is feasible. This skill provides guidance, not extra permissions.

## Definitions

- **Portable:** launch the extracted program without a traditional app installer where the OS permits.
- **Relocatable:** after moving or copying the complete application folder to a new path, drive or compatible computer, startup, configuration, local content and normal functionality still work without references to its old absolute path.
- **Self-contained:** ship the runtime and dependent binaries/assets when redistribution rights permit, otherwise explicitly identify unavoidable prerequisites.
- **Offline capable:** local functions must work without dependency downloads or a remote activation service; genuinely internet-native functions are exceptions.
- **System-bound integration:** a program's core/UI can be portable while drivers, APO, COM registration, services, extensions, or privileged OS hooks still require installation or configuration.
- A ZIP file, successful build or documentation statement does not establish verified portability.

## Mandatory feasibility gate — explain limitations BEFORE compromising

Before changing architecture or implementation, assess every significant user-requested feature for portable/relocatable feasibility on the actual target platform. When a limitation is established, **tell the user before replacing the feature, removing it, weakening it, or making a design choice requiring a compromise.** Identify five items:

1. **What cannot be done**: precise requested feature, platform or acceptance criterion, rather than generalities.
2. **Why**: specific technical/OS/security/licensing/permission/tooling reason with evidence from source code, platform APIs or tests wherever available.
3. **Impact**: which features, portable claims, users or deployment situations are affected.
4. **Alternatives**: feasible approaches such as portable core with explicit optional installed integration, changing a bounded requirement, or meeting a concrete prerequisite.
5. **Decision**: state which deviation requires the user's approval before acting.

Classify findings honestly as **Confirmed infeasible**, **Conditional: requires OS installation**, **Blocked by present access/tools**, or **Unverified: further investigation required**. Lack of access or untested assumptions must never be framed as proof of impossibility. If a blocker is found mid-implementation, stop only the affected change at a safe checkpoint, notify the user, and continue other authorized non-conflicting work. Never silently remove features because they are difficult to make portable.

Preferred concise notification:
> Requirement: [exact part]. Finding: [infeasible / OS-bound / access-blocked / unverified]. Why: [specific technical reason and evidence]. Impact: [exact behavior affected]. Options: [A, B]. Decision: [what user must consider before proceeding].

## Engineering requirements

1. **Inspect authoritative project state**: repository revision, build/dependencies, app entry point, OS integration, runtime, saved paths, current writes, and live behavior. Prior descriptions may be stale.
2. **Make the portable contract concrete**: extract-and-run distribution ZIP; no conventional app installer or elevation for core when feasible; no hidden installs, global PATH edits or registry changes; self-contained local features; move/copy survival.
3. **Resolve paths from the deployed application root**, not process CWD, machine-specific absolute paths, source tree location, shell launch location or temporary bundler extraction root. Centralize resource and data paths, quote shell paths, and test Unicode/spaces.
4. **Keep app-owned data inside the application folder by default**: settings, presets, caches, logs, models, plugins, history and optional offline packages. Explicitly expose alternative storage modes. Do not silently redirect to system profiles when portable storage cannot be written.
5. **Persist relocation-safe paths**: use paths relative to current app root or explicit tokens such as `{APP_ROOT}/models/...`. Support migration for legacy absolute paths. Distinguish user-chosen external files from bundled resources and offer remapping or import.
6. **Bundle legally redistributable dependencies**: native libraries, interpreters, runtime subprocesses, assets, models and license notices. Avoid first-run package downloads. Preserve high-quality features with configurable hardware-dependent presets rather than removing them.
7. **Respect platform boundaries**: an optional driver/APO/COM/service installer may be packaged or managed separately, with explicit permissions, repair/uninstall, rollback, version compatibility and real state detection. Do not call those OS-installed parts 'copy-only portable'.
8. **Account for security and permissions**: user profile isolation, read-only folders, safe migrations, portable secret exposure, machine-bound encryption, locking, and cleanup. Avoid embedded machine-specific credentials.
9. **Validate actual runtime after relocation**, with offline launch, persistence, representative end-to-end functions and no reliance on original location or development tools. Use a clean compatible account/VM where available.
10. **Publish honest results**: archive with known entry point, docs and required files; evidence table and exact test environments; limitations per component. State which tests were NOT performed rather than marking them passed.

## Work cycle

**Audit** → Inspect repo, execution, deployment and machine integration; perform feasibility classification and notify the user of known blockers before compromises.

**Design** → Map `app root / launcher / runtime / components / settings / cache / logs / models / plugins / temporary / optional installed integrations`. Set explicit portability acceptance gates.

**Implement** → Centralize root resolution and storage; support local dependencies and migrations; preserve features and user controls; separate OS installation lifecycle.

**Package** → Create a self-contained distributable ZIP with a single obvious launch entry point and licenses. Provide optional installation steps only for genuine OS-bound components.

**Verify** → Extract and run; launch from different CWD; rename/move to another drive/path; remove old location; test offline; save and restore settings; exercise actual features; check persistent writes and profile/registry dependencies.

**Report** → Classify `Verified portable/relocatable`, `Package built but not verified`, `Portable core with system-bound integration`, `Partial`, or `Blocked`, giving exact evidence and next decisive tests.

## Absolute safeguards

- No user requirement may be removed merely to achieve an easier portable packaging result.
- No claim of universal portability if a required device driver, APO, system service or machine-bound credential cannot move with the folder.
- No fixed `C:\`, `T:\`, user profile or absolute development path may be necessary for app-owned resources in the release.
- No invented tests, capabilities, elevated permissions, or future work.
- If an action would materially diverge from the user's requirement, present what, why, impact and options **before** adopting the alternative.

## References

Read `references/architecture.md` for implementation and data-path guidance; `references/validation.md` for evidence-based relocation tests; `references/platform-bound.md` for OS integration exceptions. Use `assets/portability-report.md` for an optional project audit. Compatible independently with ThinkingCNX, ThinkingAR and ThinkingEVO; no automatic API integration is implied.

