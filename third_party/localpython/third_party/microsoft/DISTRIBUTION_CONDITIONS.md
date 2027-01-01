# Microsoft Visual C++ runtime - distribution conditions

The publisher confirmed that he uses Visual Studio Community and authorized distribution of his own VoxWeaveSTT-derived source under Nori's Apache-2.0 license. Local Visual Studio Setup and Windows uninstall inventory confirm installed stable Visual Studio Community 2026, version 18.13.0 (18.13.12503.80), product Microsoft.VisualStudio.Product.Community, complete, launchable, non-prerelease.

The Microsoft Visual C++ runtime is not covered by Nori's Apache-2.0 source license. Microsoft retains the rights in its runtime code. No implied Microsoft affiliation or endorsement.

Developer license sources:

- Visual Studio Community 2026: https://visualstudio.microsoft.com/license-terms/vs2026-ga-community/
- Visual Studio 2026 REDIST list: https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution
- Microsoft guidance on runtime binary distribution: https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files
- Runtime compatibility/prerequisites: https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist
- Visual C++ 2015-2022 runtime use terms: https://visualstudio.microsoft.com/license-terms/vs2022-cruntime/
- Visual C++ V14 2026 runtime use terms: https://visualstudio.microsoft.com/license-terms/vs2026-ga-visualcpp-v14-redist-runtime/

The Community developer license allows an individual developer to develop/test their own applications, and distributes designated REDIST object code with applications subject to conditions. The 2026 license requires significant primary functionality, downstream distributor and end-user terms protecting Microsoft distributable code at least as much as the developer terms, and indemnification/defense obligations to Microsoft except claims solely based on the Microsoft distributable code. It prohibits redistribution of unreleased components, false trademark endorsement, and placing Microsoft distributable code under an excluded license. The Microsoft REDIST list excludes debug_nonredist components and prohibits modifying REDIST files. Python's Windows binary license separately specifies Microsoft code notice preservation, Microsoft OS/runtime targets, no false endorsement and no malicious/unlawful programs.

For the public artifact, the recommended independently verified source is the publisher's installed non-debug x64 REDIST folder, not an inferred grant based simply on copying another packaged Python interpreter:
C:\Program Files\Microsoft Visual Studio\18\Community\VC\Redist\MSVC\14.52.37025\x64\Microsoft.VC145.CRT\
Both files have version 14.52.37029.0 and valid Microsoft Authenticode signatures.
- vcruntime140.dll SHA-256 eb1ee979bf02324712346e5bdbfc59c785388bc50d18cc2688aae4b0734915a0
- vcruntime140_1.dll SHA-256 a14b4a42a2c6df04d6d53a8340816023d953406f7f3d94996c7cab30c414ff63

These exact source files are also identical to the installed signed Windows system CRT binaries. Microsoft documents that the installed v14 runtime version must be at least as new as the runtime used at build time. The replacement from official REDIST is newer than the original Python Build Standalone 14.44.35211.0 binaries; this needs requalification of the public candidate, not modification of an existing immutable build.

A public package must retain applicable Microsoft terms and require the distributors and end users to agree to protective terms, rather than merely asserting the entire package is Apache-2.0. A dedicated third-party terms file and explicit agreement before first LocalPython runtime provisioning/use are recommended; publisher must ensure the wording is appropriate for its distribution. The open-source parts remain Apache-2.0 or their respective upstream licenses. The publisher's confirmation and installed edition are evidence of a plausible developer grant; this is not a legal opinion or broad certification of every component's rights.

Do not modify the Microsoft DLL binaries, remove their digital signatures, ship prerelease/debug DLLs, use Microsoft's trademarks as endorsement, distribute the Microsoft files independently, or attempt to apply Apache-2.0 to those binaries.
