# Nori v0.45.4 — ChatGPT-MCP Tunnel Settings and Portable Packaging (2026-12-21)

## Summary

Integrates ChatGPT-MCP Tunnel lifecycle and configurable MCP listener port into Nori Settings, and fixes portable packaging so legacy Tunnel CMD wrappers are removed even when inherited from an older base package.

## Changes

- Adds MCP Server Port to Settings (1024–65535, default 8899) and persists it in Tunnel configuration.
- Applies MCP listener port changes immediately using a bind-new-before-close-old sequence; the existing listener remains active if the new bind fails.
- Automatically starts a configured Tunnel after the MCP listener is ready, and stops only the Tunnel process owned by Nori during Core shutdown.
- Adds Connect and Disconnect lifecycle actions to Settings.
- Removes the four legacy Setup/Start/Status/Stop ChatGPT-MCP Tunnel CMD wrappers from the source root and from base-derived Portable packages.
- Keeps the PowerShell implementation inside scripts/ and updates Thai documentation and contract/HTTP tests.

## Qualification

- Local full test suite: 500 tests, 498 passed, 0 failed, 2 skipped.
- Focused ChatGPT-MCP tests: 22/22 passed.
- GitHub Actions CI: exact release commit must pass the complete Node.js 24 suite and Windows lifecycle checks.
- Portable build: must pass bundled Chromium, runtime, Tunnel and lifecycle acceptance checks before publication.

## Known limitation

The Tunnel HTTP tests use a mocked manager. A live connection to the OpenAI control plane using real Tunnel credentials has not been qualified by this release process.

## Upgrade

Use the v0.45.4 Portable package. Configure Tunnel ID, Organization ID, Runtime API Key and MCP Server Port in Settings → ChatGPT-MCP Tunnel. See docs/CHATGPT_MCP_TUNNEL_TH.md.
