# Search providers

## Wikipedia (available without keys)

MediaWiki action API article search is used for `th,en,ja,zh,ko`. Only Wikipedia articles will be returned. Search results are leads, not verified citations. `web_read` is needed to review the source.

## SearXNG (general search)

By default WebAccess uses the bundled managed SearXNG or the custom endpoint and engines saved under Plugins → SearXNG. The service starts on demand. Optional legacy WebAccess override in `Config/Local.cmd`:
```batch
set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
set "NORI_WEB_SEARCH_PROVIDER=searxng"
```
A separately installed SearXNG instance must enable the JSON output format (`search.formats` includes `json`). Many public instances do not allow JSON queries, or impose rate limits. The Nori Portable distribution bundles the managed server. The separate SearXNG Brave engine does not need a Brave Search API key. A running service is not evidence that every upstream engine responds. A locally configured 127.0.0.1 endpoint is a narrow exception for the operator-chosen Search Provider; AI-specified URL reads NEVER permit loopback.

## Brave Search API (general search)

```batch
set "NORI_BRAVE_SEARCH_API_KEY=your-private-key"
set "NORI_WEB_SEARCH_PROVIDER=brave"
```
Keep Config/Local.cmd excluded from Git/Release. Provider key is only sent to the Brave Search API origin and not forwarded on redirects.

## Browser

Use `powershell -ExecutionPolicy Bypass -File scripts/Install-WebBrowser.ps1` to add Chromium to the Nori folder. Optional external installed Chromium executable:
`set "NORI_WEB_BROWSER_EXECUTABLE=T:\\Apps\\Chromium\\chrome.exe"`.
Optional `NORI_WEB_BROWSER_HEADLESS=0` launches visible browser windows. The Nori Portable distribution includes Chromium; other browser engines require their own runtime.
