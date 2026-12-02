# Contributing to Redlinify

Thank you for helping improve **Redlinify**! Please review [AGENTS.md](AGENTS.md) for architectural invariants before making code changes.

## Prerequisites

- **Node.js `>= 22.12.0`**
- **npm** (workspaces)
- **Git**

## Local Setup

```bash
git clone https://github.com/wltwror/Redlinify.git
cd Redlinify
npm install
```

## Verification Before Opening a PR

Run the full check suite locally (and Playwright E2E if your change touches `packages/ui`, routing, or HTTP/WebSocket interactions):

```bash
npm run typecheck
npm run build
npm test
npm run test:npm-pack
npm run test:e2e
```

## Pull Request Workflow

- Branch from **`develop`** (`main` is reserved for verified releases).
- Target your pull request against **`develop`** (`--base develop`).
- Inside `packages/shared/src/` and `packages/server/src/`, keep explicit `.js` extensions on all relative ESM imports (`NodeNext`).
- Never store pixel coordinates (`x`, `y`) or viewport zoom inside Git-tracked `.design/` truth files (`workspace.json`, `views/*.json`, `threads/*.json`).
- Update [AGENTS.md](AGENTS.md) alongside any invariant or tooling change.
