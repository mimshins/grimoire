# Working memories

Committed, temporary context: investigations, open questions, and in-flight work
that must survive between sessions or tools — for example a multi-session
research thread, or a study plan the author asked to keep. Not contracts and not
procedures. Per-entry working material (scope, research pack, outline) stays in
`.ai/workspace/` (gitignored).

Create one from
[`../../templates/working-memory.md`](../../templates/working-memory.md).

## Lifecycle

- **Resolve before the linked change lands:** promote the durable parts, then
  delete the file.
- Promote knowledge → an entry in `content/`; rules → `docs/`; accepted
  decisions → `decisions/`; durable agent context → `.ai/memories/`; reusable
  workflows → `.ai/skills/`.
- A working memory idle for **30 days** is promoted, updated, or deleted.
