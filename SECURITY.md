# Security Policy

## Architectural Security Guarantees

- **Loopback-Only UI Binding**: `redlinify ui` binds strictly to `127.0.0.1` (default port `4173`), never `0.0.0.0`.
- **Zero Cloud Dependencies or Telemetry**: All `.design/` truth, layout files, and checkpoints stay locally inside your repository; global UI preferences live only in `~/.redlinify/preferences.json`.
- **Path-Traversal Protection**: All file-backed identifiers (`view_id`, `thread_id`, `view_request.id`) are validated against `ID_SLUG_REGEX` before resolving disk paths, and static UI asset serving verifies resolved paths stay within the bundled `ui-dist/` root.
- **Atomic File Writes & Locking**: Shared `.design/` writes use temporary `.tmp-*` files with `fsync` + atomic `rename` guarded by exclusive lockfile creation.
- **Verified npm Provenance**: Published releases starting from `v0.4.1` are built and published directly from GitHub Actions via OIDC Trusted Publishing with SLSA v1 provenance attestations (`npm view redlinify dist.attestations`).

## Supported Versions

Only the latest `0.4.x` release line receives bug and security fixes.

## Reporting a Vulnerability

If you discover a security issue (for example, static-file path traversal, arbitrary file write via MCP/HTTP routes, or unsafe process spawning):

1. Open a private security advisory via GitHub **Security -> Advisories -> Report a vulnerability** on `wltwror/Redlinify` when enabled, or open a minimal GitHub issue asking for a private contact channel without posting exploit details publicly.
2. Include the affected Redlinify version, Node.js version, OS, and minimal reproduction steps.
