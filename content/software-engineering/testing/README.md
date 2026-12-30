---
title: Testing
summary:
  How to find out that code is wrong before a user does. Covers what to test, at
  which level, and how to trust the result.
---

# Testing

How to find out that code is wrong before a user does. A test costs time to
write, to run, and to keep. These entries are about getting the most information
for that cost.

## Entries

The entries are in reading order. They start with which tests to write and at
which level. Then come the stand-ins a test needs, tests between services, and
tests that generate their own inputs. The last one is about tests that pass and
fail on the same code.

- [What to Test, and Where](./testing-strategy.md)
- [Test Doubles](./test-doubles.md)
- [Contract Testing](./contract-testing.md)
- [Property-Based Testing and Fuzzing](./property-based-testing.md)
- [Flaky Tests](./flaky-tests.md)
