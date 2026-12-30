---
title: Evaluation and Safety
summary:
  How to know whether a system built on a model works, and how to limit the
  damage when it does not.
---

# Evaluation and Safety

How to know whether a system built on a model works, and how to limit the damage
when it does not. The same input can give a different answer tomorrow, and any
text that the model reads can try to give it orders.

## Entries

The entries are in reading order. The first three cover how to measure quality.
You measure a single answer, use a model as the grader, and measure an agent
that takes many steps. The next four cover text that attacks the system, checks
that filter it, tests that attack it on purpose, and what an agent may do. The
last one covers what to record in production.

- [LLM Evaluation](./llm-evaluation.md)
- [LLM as a Judge](./llm-as-judge.md)
- [Evaluating Agents](./agent-evaluation.md)
- [Prompt Injection](./prompt-injection.md)
- [Guardrails](./guardrails.md)
- [Red Teaming](./red-teaming.md)
- [Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md)
- [LLM Observability](./llm-observability.md)
