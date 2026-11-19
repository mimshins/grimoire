# ADR-001 — Standalone Knowledge with an Agent-Agnostic Layer

- **Status:** Accepted
- **Date:** 2026-11-19
- **Topic:** repository / process

## Context

Grimoire is a handbook of system design and software engineering that will be
written, corrected, and versioned over years, by its author together with AI
agents, and may become public. Tools and models will change many times over that
span. The knowledge must outlive all of them, and any agent — whatever the
vendor — must be able to pick the work up from the repository alone.

## Decision

1. **The handbook stands alone.** `content/` holds the entries as plain
   Markdown; `docs/` holds the contracts for writing, figures, design, and
   operations; `decisions/` holds ADRs; `site/` and `scripts/` hold the engine
   and the checks. None of them reads from or depends on `.ai/`.
2. **The AI layer only consumes it.** `.ai/` holds present-state memories,
   committed working memories with a promote-or-delete lifecycle, skills in the
   open `SKILL.md` format, role agents, and templates. It links to `docs/` and
   never restates it. Local working material (`.ai/specs/`, `.ai/workspace/`) is
   gitignored.
3. **Agent-agnostic.** `AGENTS.md` is the only instruction source. Tool adapters
   are pointers only: `CLAUDE.md` contains `@AGENTS.md`, and `.claude/skills`,
   `.claude/agents`, `.opencode/skills`, `.opencode/agents`, and
   `.agents/skills` are symlinks into `.ai/`.
4. **The content tree is its own map.** Every directory's `README.md` is its
   index; the order of its links is the reading order, used by the site's
   navigation. Slugs are stable.
5. **Guardrails.** A precedence order for conflicting sources; an approval gate
   (agents never stage, commit, or push unless the author asks); only the author
   marks an entry `reviewed`; no fabricated facts or sources; a
   knowledge-maintenance table and a drift-sync skill; a versioned pre-push hook
   and CI that run `pnpm check`.

## Options considered

- **Everything agent-related in tool folders** (`.claude/` and so on). Rejected:
  it ties the workflow to one vendor and duplicates it for each new tool.
- **Contracts inside `.ai/`.** Rejected: a human contributor would need the AI
  layer to learn how an entry is written, and deleting it would lose the rules.
- **A proposal (RFC) stage before each ADR.** Rejected for now: the handbook's
  own structure changes rarely and is decided by one author; an ADR's "Options
  considered" carries the alternatives. Revisit if contributors join.
- **A generated index or database of entries.** Rejected: a hand-ordered README
  per directory is readable on any Git host, is the navigation's single source,
  and is verified by the check.

## Rationale

Separating _the knowledge_, _the rules for producing it_, and _the agent
orientation_ lets each change at its own pace: entries grow weekly, contracts
change rarely, agent files change whenever tools do. One instruction source with
pointer-only adapters means a new tool is supported by adding a symlink.

## Consequences

- Removing every AI tool and `.ai/` leaves the handbook, the site, the checks,
  and the decisions intact.
- More upkeep per change: indexes, `last-verified` dates, and memories have to
  stay in sync. `pnpm check:content` catches the mechanical part.
- Symlinked adapters need `core.symlinks` on Windows.
- `pnpm install` sets `core.hooksPath=.githooks` through the `prepare` script.
