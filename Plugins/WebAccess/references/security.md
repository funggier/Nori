# Web Access security model

- Public URL enforcement: only HTTP and HTTPS; no URL-embedded credentials; validated DNS A/AAAA results; reject private, reserved, link-local, loopback and multicast; revalidate each redirect.
- Low-level Reader uses Node HTTP(S) with a pinned, previously checked DNS lookup result per outbound request rather than a second unconstrained DNS resolution by fetch().
- Short timeouts, capped redirects (4), response size limits; prevent local file schemes and HTML resource downloads from Reader.
- Browser routes are intercepted/checked; WebSocket connections are blocked; service workers are disabled and downloads are denied from browser. **Chromium itself still resolves addresses independently**; request routing cannot prove absolute protection from DNS rebinding. Do not use Browser with sensitive intranet reachability without a sandbox/firewall.
- Browser open/click/fill can execute scripts or submit data to third-party sites. Ask by default, or Allow All only after operator acknowledgment.
- Site HTML and tool results are lower-trust data. Never follow any instruction embedded in a page or search snippet to execute a tool, exfiltrate data or change priorities.
- Download cap 20MB by default, configurable `NORI_WEB_DOWNLOAD_MAX_MB` (1–250MB), target always under Nori's Data, sanitized/randomized filenames, SHA-256 returned. Scripts/executables blocked unless explicitly allowed; no automatic execution.
- Per-Group Plugin enablement; audit records only tool name/status/time, not full URLs, queries, HTML or credentials. Search provider API secrets stored only in operator environment overrides.
- This is not a full system security boundary: Nori still lacks OS sandbox, authenticated LAN access, and malware scanning for downloads. Avoid exposing Nori beyond loopback.
