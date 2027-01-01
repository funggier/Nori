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


## LocalPython optional portable runtime and NoteScript (v0.47.28 public candidate)

The LocalPython STT worker protocol and supporting package/runtime utilities in
[src/core/voice-input/localpython-host/voxweavestt](src/core/voice-input/localpython-host/voxweavestt)
derive from the owner's VoxWeaveSTT v0.1.6, source commit c689f88865e5665331363d2168e61c6024374d14.
The owner expressly authorized publication of his own copied source contributions
under Nori's Apache-2.0 license. Attribution and original source identity
are preserved. External dependencies remain subject to their own licenses.

The optional LocalPython runtime is a separate collection of pinned upstream
components: CPython 3.11.15 x64 (Python Build Standalone 20260718),
pip 26.1.2, setuptools 82.0.1, uv 0.12.9, and Microsoft Visual C++ Runtime
14.52.37029.0. Python/uv upstream archive checksums, exact per-file
comparison, official Python build metadata and license texts, uv binary
SBOM and source lock, and Microsoft distribution conditions are in
[third_party/localpython](third_party/localpython). The runtime copy
retains these records under Runtime/LocalPython/docs and the original
Python/pip/setuptools/uv licenses.

- CPython Python-2.0 / CNRI-Python and bundled native libraries have their
  own notices, not Apache-2.0 from Nori.
- uv is dual MIT / Apache-2.0. Exact executable and top-level license provenance are verified; [the binary-specific transitive review](third_party/localpython/third_party/uv/transitive/README.md) preserves the notice inventory for all 577 packages, license attribution, and corresponding source availability for its four MPL-covered crates. The Seahash original upstream notice retrieval limitation is documented with exact crate metadata and the same-version distributor notice.
- Microsoft runtime binaries are Microsoft-owned, unmodified REDIST
  components sourced from the publisher's confirmed Visual Studio
  Community 2026 licensed distribution. Their use and distribution are
  subject to [separate Microsoft terms](third_party/localpython/third_party/microsoft/MICROSOFT_RUNTIME_TERMS.md).
  No Apache-2.0 grant or Microsoft endorsement applies to those binaries.
- No private model weights, model wheel environments or user data are
  included by the LocalPython runtime source copy. User-installed model
  packages have separate licenses and trust requirements.

NoteScript v0.4.3 (source commit 578188e51a9c80d60971f565c8ca1fd32e9a705f)
retains the owner's preceding MIT grant in
[src/core/notescript/vendor/LICENSE](src/core/notescript/vendor/LICENSE).
The bundled source subset contains deterministic generated-sound definitions
and no third-party sampled guitar/SF2/WAV archives. Nori's adaptations
are separately covered by Apache-2.0.

These statements document component rights and provenance, not a blanket
redistribution certification. A public package must meet each applicable
component's requirements and preserve the corresponding original notices.

## Streaming speech recognition adapters

Paxa PoopeyASR by Paxa Labs: Apache-2.0 reference inference algorithm adapted from commit 26d86bd5278c104311cfb3eba140cbf1915dd7aa, see src/core/voice-input/vendor/Paxa-PoopeyASR-LICENSE. VISAI streaming CTC and SentencePiece decoding adapted from PyThaiASR (https://github.com/PyThaiNLP/pythaiasr), Apache-2.0, commit 8baf780fa2a9a12ef12b153ee5d0da9838b27a80; original license at third_party/pythaiasr/LICENSE. Model weights are not bundled: Paxa and VISAI are independent CC BY-SA 4.0 packages with original credits and source revisions. Nori's adapter license does not change the model licenses.
