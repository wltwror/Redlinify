# Changelog

All notable changes to **Redlinify** are documented in this file.

## [0.4.2] — 2026-12-02

### Added
- **Official MCP Registry Manifest & Automated Publish**: Added `server.json` (`io.github.wltwror/redlinify`) synced via `npm run version:bump`, `mcpName` in the published npm manifest, expanded npm discoverability keywords, and automated passwordless `mcp-publisher` publishing over GitHub OIDC in `release.yml`.
- **Open-Source Documentation & GitHub Templates**: Added `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, GitHub issue/PR templates, and `dependabot.yml`, plus updated `README.md` with an npm version badge, `claude mcp add` one-liner, MCP prompts/resources docs, and `v0.4.0` shortcuts / My Edits revert documentation.

### Fixed
- **npmjs.com README Visuals & `bin` Normalization**: Rewrote `<picture>`, `docs/media/*` (using light-mode SVGs), video links, and repository document links to absolute GitHub URLs in staged npm tarballs, and normalized `bin.redlinify` to `dist/cli.js` to eliminate npm 12 publish warnings.
- **Content-Hash WebSocket Self-Write Suppression**: Replaced timestamp-only self-write tracking in `packages/server/src/web.ts` with SHA-256 content-hash verification (`withSelfWrite`/`classifyOrigin`) and per-resource origin tracking so immediate post-UI external edits classify accurately.

## [0.4.1] — 2026-12-01

### Added
- **MCP Workflow Prompts & Read-Only Resources**: Registered 3 prompts (`draft-architecture`, `draft-er-schema`, `review-feedback`) and 4 read-only resources/templates (`redlinify://workspace`, `redlinify://decisions`, `redlinify://workflow`, `redlinify://views/{view_id}`) without increasing tool wire schema size.
- **Centralized Versioning & npm Update Check**: Added `version.ts` (`readPackageVersion()`), `npm run version:bump -- <semver>` (`scripts/bump-version.mjs`) to synchronize workspace manifests and lockfile, and npm-aware `redlinify update --check`.
- **OIDC Trusted Publishing Release Workflow**: Updated `.github/workflows/release.yml` for passwordless npm OIDC Trusted Publishing with SLSA provenance and manual `workflow_dispatch` support.

## [0.4.0] — 2026-11-28

### Added
- **Canvas Keyboard Shortcuts**: Added `r` (Auto-Layout), `n` (new box/entity at cursor), `1`–`9` (tab switching), `Shift+0` / `Ctrl+0` (100% zoom reset), and `Space` tap to Fit View alongside `Space+drag` pan.
- **Inline Diffs & Checkpoint Revert**: Added the **My Edits** drawer tab and `WorkspacePendingTab` inline node/field diff views with per-item revert, plus right-click **Revert to Unmodified** on modified nodes and edges.
- **Drawer Toggle Cooldowns**: Re-clicking triage pills, drawer tabs, or node thread badges cleanly toggles the inspector drawer closed.
- **Multi-Project Isolation & Live Graph Scale**: Isolated `findProjectRoot()` at `.git/` boundaries, added dynamic MCP `roots/list` syncing, atomic `--auto-port` kernel binding, `OR`-aligned ELK + Corridor A* edge routing, `<OverflowTooltip>` portals, and elevated expanded ER/card lists.

### Fixed
- Stabilized WebSocket watcher timeouts and Playwright E2E drawer/auto-layout timing on CI.

## [0.3.0] — 2026-11-26

### Added
- **Self-Contained npm & `npx` Packaging**: Added `.npm-stage/` bundling (`npm run build:npm`, `npm run test:npm-pack`) shipping the compiled server, shared core, built React UI, and `skill/SKILL.md` in a single `redlinify` package.
- **General Flowchart Shapes & Canvas Dock**: Added `card`, `decision`, `terminal`, and `store` shapes, global `~/.redlinify/preferences.json` persistence, and the floating bottom Canvas Dock.
- **Cross-OS CI & Playwright E2E**: Added Ubuntu, macOS, and Windows verification plus headless Chromium E2E tests and the `examples/fleet-er` workspace.

### Fixed
- Centered viewport cleanly on `TB`/`LR` toggles and eliminated confusing `+1 more` collapse states on cards.

## [0.2.1] — 2026-11-25

### Added
- **One-Line Installers**: Added `scripts/install.sh` (macOS/Linux/WSL) and `scripts/install.ps1` (Windows PowerShell) with fallback user-local linking.
- **Trackpad / Mouse Viewport Controls**: Added responsive panning/zooming, accelerated arrow-key pan, bottom-left `Scroll: Pan | Zoom` switcher, and refactored inspector drawers and hooks.

## [0.2.0] — 2026-11-25

### Added
- **Diagram Export & Quick Search**: Added `PNG 2x`, `SVG`, `Mermaid .mmd`, `Copy Mermaid`, and `JSON` exports, plus scrollable overflow tabs and typo-tolerant quick search (`Ctrl+K` / `/`).
- **Self-Updating Git CLI**: Added `redlinify update` and `redlinify update --check` for cloned installs.

## [0.1.0] — 2026-11-25

### Added
- Initial open-source release of Redlinify: `.design/` Git-native storage with cross-process file locking and semantic diffs, 6-tool stdio MCP server with auto-starting loopback UI (`127.0.0.1:4173`), React Flow architecture cards & Crow's Foot ER diagrams, violet lock guards, anchored threads & Decision Log, Dark/Light themes, and per-view undo/redo.
