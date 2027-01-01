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
| OngoingUnderstanding SQLite store | [funggier/OngoingUnderstanding](https://github.com/funggier/OngoingUnderstanding) | 0.2.0 (Nori adaptation) | **MIT**, see [src/core/understanding/LICENSE](src/core/understanding/LICENSE) |

Although the upstream projects share the same owner, their previously
published MIT copyright notices and license grants remain in force.
Apache-2.0 on Nori Core does not replace them.

## Copied EpiWeave component with preserved Apache-2.0 license

The optional EpiWeave Knowledge Plugin includes upstream files from
[funggier/EpiWeave](https://github.com/funggier/EpiWeave)
(v0.1.0, source revision 04dc0b6), under **Apache-2.0**, see
[Plugins/EpiWeave/LICENSE](Plugins/EpiWeave/LICENSE).

Nori-specific Tool Broker and UI adaptations are Nori-authored code under
Apache-2.0; the upstream EpiWeave project remains independently usable.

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

## npm dependencies embedded in three Plugin vendors

The Portable ZIP embeds production modules under
`Plugins/LocalComputer/vendor/node_modules/` and
`Plugins/CreativeApps/vendor/node_modules/` and
`Plugins/WebAccess/vendor/node_modules/`, as resolved by the
respective package-lock files. These modules are **not** owned or
licensed by Nori merely because they are included.

The current installed dependency inventory is generated from real
package manifests in [docs/DEPENDENCY_LICENSES.md](docs/DEPENDENCY_LICENSES.md).
At the time of the Web Access dependency refresh, **154 installed package copies**
declared MIT (127), Apache-2.0 (7), ISC (12), BSD-3-Clause (4),
BSD-2-Clause (3), or MIT-0 (1). Original LICENSE/COPYING files are
preserved where shipped; packages with no dedicated LICENSE file retain
their declaration in package.json. No installed package lacked declared
license metadata during this inspection.

After changing dependencies, regenerate and review the inventory:

```powershell
node scripts/generate-dependency-licenses.mjs
```

## Playwright Chromium Headless Shell in the Portable ZIP

Nori Web Access uses **Playwright Core** (see npm inventory). The v0.44.1
Portable ZIP includes only the Chromium-derived **Headless Shell** under
`Runtime/Browsers/chromium_headless_shell-*/`. It is the runtime used by
Nori Web Access's default headless browser automation.

The Headless Shell payload retains its upstream
`LICENSE.headless_shell` notice and the FFmpeg `COPYING.LGPLv2.1` notice
where supplied. These upstream notices must remain with the corresponding
binary. The full Chrome for Testing browser executable is intentionally
excluded from the public Portable ZIP because its binary redistribution
terms were not established for this release.

Headed/visible browser automation through LocalComputer uses a separately
installed Chrome executable or an operator-configured browser path; it is
not included in the v0.44.1 Portable ZIP. Users who install additional
browsers are responsible for obtaining them from the upstream provider and
following the applicable terms.

Nori retains upstream reference license texts at
[third_party/chromium/LICENSE](third_party/chromium/LICENSE) and
[third_party/chrome-for-testing/LICENSE](third_party/chrome-for-testing/LICENSE).
The Chrome for Testing repository LICENSE is not represented as a license
for the excluded Google browser binary. Apache-2.0 on Nori Core does not
license third-party browser binaries.

## OpenAI Secure MCP Tunnel client in the Portable ZIP

Nori Portable bundles the official Windows x64 `tunnel-client.exe` from [openai/tunnel-client](https://github.com/openai/tunnel-client), pinned to v0.0.23. The executable is downloaded from the official release during the portable build and verified against the published archive SHA-256 plus the pinned binary SHA-256 in `third_party/tunnel-client/`. The upstream project is licensed under **Apache-2.0**; see `third_party/tunnel-client/LICENSE`. The official Windows amd64 dependency license report and SPDX 2.3 inventory are preserved as `windows-amd64-DEPENDENCY-LICENSES.txt` and `windows-amd64.spdx.json`. The ZIP also retains the upstream release checksum manifest.

Nori uses the official tunnel client as a transport bridge to its loopback Streamable HTTP MCP endpoint. Nori does not fork or reimplement the tunnel protocol. See [ChatGPT-MCP Secure Tunnel guide](docs/CHATGPT_MCP_TUNNEL_TH.md).

## SearXNG Windows runtime in the Portable ZIP

The package includes a separately running SearXNG HTTP service (AGPL-3.0-or-later) and an embedded CPython distribution. See [runtime notices and source information](third_party/searxng/NOTICE.md). The Portable ZIP retains the complete upstream archive, the modified application code, the build recipe, and the license materials distributed with Python and the locked wheels.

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

## Portable npm 11.16.0

The official Node.js v24.18.0 Windows-x64 distribution includes npm 11.16.0 (Artistic-2.0). The entire verified npm tree, including its dependency license files, is preserved in Runtime/node_modules/npm. The precise pinned archive provenance, SHA-256 and every payload hash are recorded in scripts/node-runtime-lock.json and Runtime/npm-manifest.json. Nori-owned npm.cmd and npx.cmd point only to the sibling bundled Node executable.
