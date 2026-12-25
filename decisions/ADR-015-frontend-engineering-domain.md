# ADR-015 — The Frontend Engineering Domain

- **Status:** Accepted
- **Date:** 2026-12-25
- **Topic:** content

## Context

The author asked for a frontend domain. The open domains cover the browser only
where a server meets it: cross-origin requests, injection, sign-in, CDNs, and
real-time delivery. Nothing explains what the browser itself does, how an
interface is built, or who can use it.

Frontend frameworks change faster than the browser under them. A page about one
framework's interface is out of date within a year or two.

## Decision

1. **Open the `frontend-engineering` domain** with eight sections, in reading
   order: How the Browser Works, CSS and Layout, Components and State, Rendering
   and App Architecture, Web Performance, Accessibility and Languages, Frontend
   in Practice, and Frontend Interview Problems.
2. **Entries are framework-neutral.** They teach the mechanism with the web
   platform's own interfaces. A framework is an example with a version or a
   date, and no entry is about one framework.
3. **Browser support carries a date.** A feature that is not in every engine
   says where it works, and when that was true.
4. **Frontend design questions have their own section.** This is an exception to
   [ADR-014](./ADR-014-ai-engineering-domain.md), which put the AI questions in
   the shared Interview Problems. They use the same `problem` type.
5. **Topics with a home stay there.** Cross-origin requests, injection, OAuth,
   CDNs, real-time delivery, CRDTs, and general testing are linked. Only the
   term "accessibility tree" moves, from Computer and Browser Use to Semantic
   HTML and ARIA.

## Options considered

- **A section for one framework.** It would help most in an interview about that
  framework. Rejected: it goes out of date first, and it favors one product.
- **A few sections inside Software Engineering.** Rejected: the entries rest on
  how the browser works, which is not a topic of that domain.
- **Frontend questions in the shared Interview Problems.** Rejected: that
  section already has 28 entries, and frontend design is usually a separate
  interview round with different requirements.

## Rationale

The platform is the part that lasts. A reader who knows why layout is expensive,
what hydration does, or how focus moves can judge any framework, including the
next one.

## Consequences

- The map shows eight more sections, and more sections share a color.
- Interview problems live in two places. Each section's index links to the other
  where it helps.
- Support statements go stale first. The yearly `last-verified` warning is the
  upper limit.
