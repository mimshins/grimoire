# Spec Template

Copy to `.ai/specs/<kebab-task>.md` (local, gitignored) for an engine, design,
or structural change that involves real trade-offs. Entries do not use specs;
they use the pipeline in `docs/authoring.md`.

```md
# Spec — <Task>

## Goal

<What should be true when this is done, from the reader's or author's side.>

## Non-goals

## Constraints

<Contracts in docs/ and ADRs this must respect.>

## Approach

<The chosen approach and the alternatives considered.>

## Tasks

1. <Ordered, verifiable steps.>

## Verification

<Commands, and what to look at in the browser and in print preview.>

## Docs and decisions to update

<docs/ sections; an ADR if the change is hard to reverse.>
```
