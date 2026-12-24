# ADR-013 — TypeScript for the Engine, the Scripts, and the Figures

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** engine / tooling

## Context

The code was JavaScript with types in some comments, and nothing checked them.
It had grown to almost 200 files, and a wrong name or a missing value was found
only by running the page.

## Decision

1. **All code in `site/` and `scripts/` is strict TypeScript.** This replaces
   "plain ES modules (`.mjs`, JSDoc types)" in point 2 of
   [ADR-002](./ADR-002-static-site-engine.md).
2. **`tsc` only checks.** Node runs the files as they are, and esbuild removes
   the types for the browser. `pnpm check` includes `pnpm check:types`.
3. **Only syntax that can be removed is allowed** (`erasableSyntaxOnly`), so
   there are no enums, namespaces, or parameter properties.
4. **Types are not switched off.** The linter refuses `any` and the comments
   that silence the checker.
5. **The browser still loads JavaScript** from the same addresses. esbuild now
   compiles the figures too, which were copied before.

## Options considered

- **Checked JSDoc comments.** No renames and no new file type. Long types are
  hard to read in comments, and strict checking needs many of them.
- **Compile with `tsc`.** It needs an output folder for code that Node can run
  directly.
- **Types for the engine only.** Smaller, but the figures and the browser
  scripts are most of the code, and they break where no test looks.

## Consequences

- Node.js 24 is the lowest version that works, as before.
- Node and esbuild do not check types, so a type error does not stop `pnpm dev`
  or `pnpm build`. `pnpm check`, the pre-push hook, and CI find it.
- `noUncheckedIndexedAccess` is off. An index past the end of a list is not a
  type error.
- The shapes that the build and the browser share are in `site/lib/types.ts`.
- Older ADRs name files by their old extension.
