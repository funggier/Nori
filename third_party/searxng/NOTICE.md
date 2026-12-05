# SearXNG runtime for Nori

This directory bundles SearXNG from upstream commit `e4b326b57f05b211727d7b59be6ad867028e0382` (2026.12.3, AGPL-3.0-or-later), as a separate local HTTP service.
The complete upstream source archive is in `searxng-upstream-source.zip`; the installed, modified application source and its license are under `Upstream`.
Nori's build inputs and exact Windows adaptation are in `third_party/searxng` and `scripts/Build-SearXNG-Runtime.ps1` in the Nori package.
The Windows change removes the POSIX username lookup from Valkey error reporting. Build metadata is frozen to the corresponding upstream revision.

The embedded CPython 3.13.17 Windows x64 runtime retains its license in `Python`.
The packaged Python distributions retain their respective notices and license metadata under `Packages`.
The build lock pins each distribution and the SHA-256 of the Windows-compatible wheel used to build it.
