# uv 0.12.9 - exact Windows x64 transitive notices and source availability

This notice set applies to the untouched official uv executable SHA-256 b5d230c79ffa3629422f48bfce0766e9827769608a79bbb4e4e540081f59d97c, source revision 9f928602938ac5cf1cd6b294a725833c16f5720e. The executable was verified against the official release ZIP SHA-256 ddbfcee1ac615a0499f6aa97b5ec8ebdf3ee4a7714a48055ec2ba0030e3cf810. Upstream: https://github.com/astral-sh/uv/releases/tag/0.12.9.

## Inventory and attribution

- UV_TRANSITIVE_LICENSES.json records every package reported by the binary's exact embedded cargo-auditable dependency graph, each declared license, original notice path(s), archive/source provenance, SHA-256 and license-text reference.
- UV_TRANSITIVE_SUMMARY.json provides the machine-readable review summary. All 511 registry package archives were downloaded directly from the official crates.io CDN and verified against the exact published checksums in the upstream Cargo.lock. Of these, 473 are runtime-marked and 38 build-marked. 66 embedded workspace packages were reviewed from the official uv Git commit archive; its Cargo.lock matched exactly. All 577 package identities were compared against the embedded binary inventory.
- notices/ contains 1,046 byte-preserved, content-deduplicated notice/attribution/license files. The per-package inventory maps each original file to the preserved notice. Notices are not rewritten or relicensed by Nori.
- Where a registry package omitted license files, the original files were located in its package-pinned upstream VCS commit, or the exact upstream source was matched to its registry source. priority-queue uses SPDX-license-named files within the registry package. The one exception is seahash 4.1.0: the checksum-verified registry archive states MIT and identifies its authors, but the pinned Redox GitLab notice was not accessible. The full MIT copyright and permission text from the Debian distributor's exact rust-seahash 4.1.0-1 package is included, explicitly identified as such, together with the registry declaration. No author, copyright year or license grant was invented.
- The official uv release ZIP itself did not include a transitive notice archive. This preservation is a downstream evidence-backed notice review, not a claim that every future dependency or platform is covered.

## MPL-2.0 source availability

The uv binary includes unchanged upstream MPL-2.0 crate source. This distribution elects the MPL-2.0 alternative for priority-queue (which also offers LGPL-3.0-or-later) and MIT for configparser (which also offers LGPL-3.0-or-later). Other license terms are recorded as declared by their authors; no mandatory GPL or LGPL expression without a permitted alternative was found in this binary-specific inventory.

Under MPL-2.0, sections 3.1-3.2, recipients of the executable are informed where to obtain the corresponding covered source in its original license. The exact unmodified, checksum-verified registry source archives are available at no additional cost in the accompanying mpl-source/ folder of this same distribution:

- astral-pubgrub-0.6.1.crate, SHA-256 256f4b5dd820e4766065c4fefa7fefb7dda0234f8ced054b4ea6909af6a92c86; upstream https://static.crates.io/crates/astral-pubgrub/astral-pubgrub-0.6.1.crate
- astral-version-ranges-0.2.2.crate, SHA-256 81129e143a7bcea263d5a2c50b8be47ac58365dde618bc1ac50f69f497c9cb63; upstream https://static.crates.io/crates/astral-version-ranges/astral-version-ranges-0.2.2.crate
- option-ext-0.2.0.crate, SHA-256 04744f49eae99ab78e0d5c0b603ab218f515ea8cfe5a456d7629ad883a3b6e7d; upstream https://static.crates.io/crates/option-ext/option-ext-0.2.0.crate
- priority-queue-2.7.0.crate, SHA-256 93980406f12d9f8140ed5abe7155acb10bb1e69ea55c88960b9c2f117445ef96; upstream https://static.crates.io/crates/priority-queue/priority-queue-2.7.0.crate

A .crate file is a gzip-compressed source tar archive; these are the exact upstream source forms and contain their copyright and license notices. They can be extracted with any tar/gzip-capable archive utility. The MPL-covered source remains MPL-2.0 and is not subject to an added Microsoft/Nori restriction. The larger work does not change these notices or license rights. See https://www.mozilla.org/en-US/MPL/2.0/ for MPL-2.0 and https://www.mozilla.org/en-US/MPL/2.0/FAQ/ for the publisher's general guidance on executable distributions.

Retain this entire notice and source-availability set with redistribution of this exact uv binary. For a changed uv version, target platform or build, repeat the binary-specific dependency and source-availability review.
