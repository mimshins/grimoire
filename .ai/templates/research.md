# Research Pack Template

Copy to `.ai/workspace/<slug>/research.md` (gitignored). It is the evidence an
entry stands on: every claim tied to a source that was opened. See
[`docs/authoring.md`](../../docs/authoring.md#sources).

```md
# Research — <Entry Title>

Scope: `.ai/workspace/<slug>/scope.md` · Researched: YYYY-MM-DD

## Claims

### <Scope question 1>

- <Claim, in your own words.> — [key], <section or page>
- <Claim.> — [key], <section or page>

## Numbers

| Number | Value | Provenance                                  |
| ------ | ----- | ------------------------------------------- |
| <what> | <n>   | [key], <where> — or `scripts/experiments/…` |

## Sources

- **[key]** <Authors>. "<Title>." <Venue>, <Year>. <URL> — opened YYYY-MM-DD.
  <Primary | secondary>. <One line on what it is good for.>

## Disagreements and caveats

<Where sources differ; what is version-specific or likely to go stale.>

## Gaps

<Questions with no acceptable source. The author decides: drop, or accept as
`[unverified]`.>
```
