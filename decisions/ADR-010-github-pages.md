# ADR-010 — A Public Repository, Published on GitHub Pages

- **Status:** Accepted
- **Date:** 2026-12-24
- **Topic:** repository / hosting

## Context

The author accepted the handbook's entries and asked for the site to go live on
GitHub Pages. The repository was private. GitHub refused to enable Pages for it,
because the account's plan supports Pages only on public repositories.

## Decision

1. **The repository `mimshins/grimoire` is public**, with its whole history.
2. **The site is served by GitHub Pages** at
   <https://mimshins.github.io/grimoire/>.
3. **CI publishes it.** A push to `main` runs the checks and the build, and a
   second job deploys that same build. Nothing is published when a check fails,
   and no built files are committed.
4. **There is no license yet.** Readers may read the handbook, and all rights
   are reserved until the author chooses a license.

## Options considered

- **A second, public repository for the built site only.** It keeps the source
  private and costs nothing. It lost because it adds a deploy key and a second
  repository to look after.
- **A paid GitHub plan.** It allows Pages on a private repository. It lost
  because it costs money for privacy the author does not need.
- **Another static host.** The build runs anywhere, so this stays possible. It
  adds an account for no gain today.

## Consequences

- Everything committed is public at once, including old commits. Private notes
  belong in `.ai/workspace/` and `.ai/specs/`, which git ignores.
- The site lives under a path, `/grimoire/`. That works because every URL in the
  build is relative ([ADR-002](./ADR-002-static-site-engine.md)).
- An unknown address shows GitHub's own 404 page.
- How to publish and how to go back are in the
  [runbook](../docs/runbook.md#deployment).
