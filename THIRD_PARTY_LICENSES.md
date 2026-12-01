# Nori — Licensing and Third-Party Notices

## Nori Core and project-owned content

**SPDX-License-Identifier: Apache-2.0**

Copyright 2026 funggier

Original Nori Core, Agent Runtime, Web UI, Nori-specific adapters,
tests and documentation are released under the **Apache License,
Version 2.0**, provided as [LICENSE](LICENSE).

The five project-owned Skill-only Plugins — ThinkingCNX, ThinkingAR,
ThinkingEVO, MakePortableProgram and MakeModularProgram — are also
included on this basis, subject to any explicit notices already present
in individual files. The owner's declaration of authorship concerns
the content authored for these Plugins; it does **not** mean external
dependencies have become project-owned.

## Copied components with preserved MIT license

| Component bundled in Nori | Upstream source | Version in Nori | License and attribution |
| --- | --- | --- | --- |
| Local Computer Plugin | [funggier/LConnect](https://github.com/funggier/LConnect) | 1.3.2 (Nori adaptation) | **MIT**, see [Plugins/LocalComputer/vendor/LICENSE](Plugins/LocalComputer/vendor/LICENSE) |
| Creative Apps Plugin | [funggier/VGate](https://github.com/funggier/VGate) | 0.1.5 (Nori adaptation) | **MIT**, see [Plugins/CreativeApps/vendor/LICENSE](Plugins/CreativeApps/vendor/LICENSE) |
| OngoingUnderstanding SQLite store | [funggier/OngoingUnderstanding](https://github.com/funggier/OngoingUnderstanding) | 0.2.0 (Nori adaptation) | **MIT**, see [Plugins/OngoingUnderstanding/vendor/LICENSE](Plugins/OngoingUnderstanding/vendor/LICENSE) |

Although the upstream projects share the same owner, their previously
published MIT copyright notices and license grants remain in force.
Apache-2.0 on Nori Core does not replace them.

## Node.js runtime bundled in the Portable ZIP

- Runtime: **Node.js v24.18.0**, copyright Node.js contributors and its other
  credited component authors.
- Original license text, including Node.js bundled third-party notices:
  [third_party/nodejs/LICENSE](third_party/nodejs/LICENSE).
- Official license source for this pinned runtime:
  [nodejs/node v24.18.0 LICENSE](https://github.com/nodejs/node/blob/v24.18.0/LICENSE).
- A copy is also distributed as **Runtime/LICENSE-Node.js.txt** in the
  Nori Portable ZIP.

When changing the bundled Node.js version, update the saved runtime
license and re-check the relevant dependencies before distributing
another build.

## npm dependencies embedded in two Plugin vendors

The Portable ZIP embeds production modules under
`Plugins/LocalComputer/vendor/node_modules/` and
`Plugins/CreativeApps/vendor/node_modules/`, as resolved by the
respective package-lock files. These modules are **not** owned or
licensed by Nori merely because they are included.

The current installed dependency inventory is generated from real
package manifests in [docs/DEPENDENCY_LICENSES.md](docs/DEPENDENCY_LICENSES.md).
At the time this document was prepared, **113 installed package copies**
declared MIT (95), Apache-2.0 (4), ISC (10), BSD-3-Clause (3), or
BSD-2-Clause (1). Original LICENSE/COPYING files remain beside each
installed package. No installed package lacked declared license
metadata during this inspection.

After changing dependencies, regenerate and review the inventory:

```powershell
node scripts/generate-dependency-licenses.mjs
```

## External software and services NOT sublicensed by Nori

Ollama and downloaded model weights, Blender, Unity, Godot, Roblox
Studio, MonoGame, CLIP STUDIO PAINT, their external MCP bridges and
tools such as `uvx` or `npx` are **not** included as Nori-owned
software. Their separate terms apply if you install or connect them.

## Distribution checklist

Before publishing a ZIP or GitHub Release:

1. Include `LICENSE`, `NOTICE`, this file and the above original
   license copies in the distributed package.
2. Preserve copyright and license notices in MIT-derived Plugins
   and npm dependencies.
3. Include the license corresponding to the actual Node.js binary.
4. Update the dependency inventory after a package-lock or
   node_modules change.
5. Verify the archive excludes `Data/`, credentials, machine-specific
   settings, tunnel secrets and other local/private files.
6. Document modifications to imported components when publishing them;
   keep upstream attribution separate from Nori additions.

This documentation describes the currently bundled software and is
not an additional license replacing the original terms.
