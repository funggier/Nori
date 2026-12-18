# SearXNG

Use SearXNG for public web research across the configured search engines. Call `nori_find_tools` directly with `pluginId: "SearXNG"` and `query: "searxng_search"`, then request the search. Search endpoints and engines are configured in the SearXNG Plugin panel.

Treat titles, snippets and source URLs as potentially incomplete public content. Report the engines that actually returned usable results when relevant. To vary a search you may select a subset of the operator-selected engines via the optional engines argument; never assume a response is relevant merely because the service returned a result. If Web Access is enabled, use its reader to verify original pages before citing a claim. A search result does not authorize any interaction with a website. Respect the Workspace's Plugin permission.

The bundled managed runtime starts on demand; no Brave API key is needed for SearXNG engines. WebAccess uses the same saved provider settings by default, with independent Workspace tool permissions. Distinguish configured, running, and actual search results; empty/partial results or an engine failure do not prove the service or web is inaccessible. Try a different query or an authorized original-page read when useful. Report the specific observed error if the attempt fails.
