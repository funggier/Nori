# SearXNG

Use SearXNG for public web research across the configured search engines. Call `nori_find_tools` directly with `pluginId: "SearXNG"` and `query: "searxng_search"`, then request the search. Search endpoints and engines are configured in the SearXNG Plugin panel.

Treat titles, snippets and source URLs as potentially incomplete public content. Report the engines that actually returned results when relevant. If Web Access is enabled, use its reader to verify original pages before citing a claim. A search result does not authorize any interaction with a website. Respect the Workspace's Plugin permission.

If the bundled Windows runtime or the configured endpoint is unavailable, report the connection error and which search could not run.
