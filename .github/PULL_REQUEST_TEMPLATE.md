## Summary

<!-- What changed and why? -->

## Verification Checklist

- [ ] Target branch is `develop` (not `main` for feature/fix work)
- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes
- [ ] `npm test` passes
- [ ] `npm run test:npm-pack` passes (if packaging, MCP, CLI, or `server.json` changed)
- [ ] `npm run test:e2e` passes (if `packages/ui`, routing, or HTTP/WebSocket behavior changed)
- [ ] Updated `AGENTS.md` if architectural invariants or workflows changed
