# LocalPython provider (Windows x64, offline)

LocalPython imports `.lpmodel` archives. These use the existing Universal V4
STT manifest and Worker protocol 2 internally; rename/copy an existing
VoxWeaveSTT `.vwmodel` with an identical ZIP payload to `.lpmodel` to use it.
Nori does not modify the original. LocalPython is separate from LocalONNX and
Ollama and never loads a model archive automatically.

Provision the optional runtime from a trusted, explicitly selected portable
runtime folder containing `python/python.exe` (CPython 3.11 x64 with pip's
vendored packaging metadata utilities) and `tools/uv.exe`. The Nori host
copies those portable files into Data/ModelPackages/LocalPython/runtime,
preserves their notices, and uses the included worker bootstrap. No machine
Python, PATH installation, system changes, or hidden downloads are used.
The model wheel environment is installed offline from the verified archive.

Inspection validates ZIP metadata and SHA-256 of all declared entries before
showing the archive hash, package identity and declared license/source. An
explicit external-code trust confirmation must bind to that archive SHA-256.
Installation copies the selected archive to private staging, validates the
digest again, and atomically installs its assets without starting its worker.
The runtime and model live under the installation's Data directory and persist
only until explicitly removed. Installed model IDs are package-id@version.
Uninstall removes only the matching ownership-marked package and refuses
unknown additions. It preserves reusable wheel environment caches.

A worker runs with the user's operating-system permissions, NOT in a sandbox.
A trusted runtime and user-reviewed model package are required. Hashes verify
identity/integrity, not authorship or legal rights. Package metadata may declare
commercial restrictions or review-required licenses; Nori does not certify
them. Nori does not redistribute the user's model weights. Only the selected
LocalPython model receives the voice WAV and only through process stdin.
The Nori host validates 16 kHz mono PCM16, sends short frames via worker JSONL,
and returns final transcripts. It writes no voice recordings or transcripts.
External worker behavior is not technically sandboxed. Model files and the
shared dependency environment are independently rehashed before each inference;
changes fail closed. The Node parent passes a deliberately restricted
environment without API keys and provides cancellation/close process cleanup.

## Provenance
The validator, offline wheel/runtime support, Worker v2 client, language
normalizer and worker bootstrap derive from the user's existing VoxWeaveSTT
repository at commit c689f88865e5665331363d2168e61c6024374d14 (v0.1.6).
Adaptations: .lpmodel filename, Nori-specific ownership marker, explicit
archive digest/trust ledger, dedicated Nori data root, isolated interpreter
startup flags, bounded stdin and stdout, no external application/server.
Model manifests, runtime notices and upstream package rights stay attached
to their corresponding model/runtime assets. Do not treat this as an
independent license grant for third-party wheel/model assets.

## Bundled runtime verification and Windows lifecycle

A trusted Nori build can carry an optional runtime source at
Runtime/LocalPython. Its runtime-manifest.json enumerates every included file
(excluding itself) with relative path, SHA-256, and size. The built-in provision
action calls provisionRuntime(sourceDir,{verifyManifest:true}); missing,
mismatching, duplicate, unsafe, or unexpected manifest entries fail before any
runtime execution. Source and copied bytes are verified; the copied provenance
manifest and license files are retained. The read-only CLI
`node src/core/voice-input/localpython-host/verify-runtime-source.mjs Runtime/LocalPython`
verifies the package without launching Python/uv. Explicitly selected
third-party portable runtime folders without a manifest remain supported as
trusted executable sources. A manifest is integrity evidence, not a signature.

On Windows, inference temporarily acquires an unused installation-owned
SUBST drive to avoid native DLL path limits in deeply nested portable folders.
It never remaps an occupied drive, records ownership under
Data/ModelPackages/LocalPython/localpython-drive.json, and removes the
mapping when the host exits. The Windows host uses a non-inheritable
kill-on-close Job Object for descendants; Nori cancellation also terminates
the host's owned process tree. For forced Stop-Nori fallback, after owned
processes have stopped, call
`node src/core/voice-input/localpython-host/release-stale-alias.mjs <DataDir>`.
It refuses a live owner and does not remove another installation's drive.

Verified in actual Windows acceptance: copied WhisperTiny multilingual
.lpmodel, no network model downloads, verified portable runtime source,
synthetic PCM speech recognized exactly as "Hello world. The weather is
sunny today.", rejected missing/tampered manifest and wrong archive digest,
active cancellation, modified worker and extra-file refusal, uninstall,
alias cleanup after success/abort and forced owner termination. These are
functional tests, not a multilingual or Thai recognition accuracy benchmark.

Package authors may additionally declare rights.usage as personal-only,
commercial-allowed, or review-required. Omission keeps legacy manifests
byte-for-byte compatible; inspection and catalogs display review-required as
the conservative default without modifying the signed/hashed source manifest.
This metadata supports informed user decisions, not automated legal inference.
Personal-only model testing is permitted only where the model's own terms
allow it; restricted models must not be publicly redistributed merely because
they are technically compatible with LocalPython.