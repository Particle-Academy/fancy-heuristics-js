# Contributing to @particle-academy/fancy-heuristics-js

Notes for anyone, human or agent, working ON this package's code. How to USE the
package is in [AGENTS.md](./AGENTS.md); what it is, is in [README.md](./README.md).
`CLAUDE.md` is a symlink to this file, so Claude Code reads these notes when it
works in this repo.

## Build / test

```bash
npm install
npm run build   # tsup → ESM + CJS + IIFE + react entry + d.ts
npm test        # node:test
npm run lint    # tsc --noEmit && eslint .
```

Tests live in `tests/` (`*.test.ts`, with a DOM helper in `tests/dom.ts`).

## Invariants

These are promises the README makes to consumers; keep them true.

- **Zero runtime dependencies.** `@particle-academy/fancy-auto-common` and
  `react` are peers. The fancy-auto-common import is dynamic and best-effort, so
  the peer never becomes a hard dependency; React is never bundled.
- **Labels come from the activated control only.** A container's text is never
  used, form values are never read, and `data-testid` is not used.
- **Consent is denied by default.** Without a grant nothing is attached and
  nothing is sent.
- `batchId` stays the same when a refused batch is retried, so the server never
  stores it twice. `sessionId` is never generated with `Math.random`.
- The v1 builders (`buildPageview`, `buildClick`, ...) stay exported; the server
  accepts both wire versions.

## Changelog

Update `CHANGELOG.md` (Keep a Changelog) in the same commit as the change.
