---
title: Go, From Syntax to Production
summary:
  Go 1.27 from the first line to a running service. The language, concurrency,
  modules and publishing, the standard library, and the runtime.
status: reviewed
---

# Go, From Syntax to Production

Go is a small language with a large standard library and a toolchain that does
most of what other ecosystems install. This booklet takes that seriously. It
builds with what ships with Go first, shows where that starts to hurt, and only
then looks at a library.

It is for two readers. If you know another language, Part I gets you writing Go
quickly, with a warning wherever a habit from TypeScript or Python causes a bug.
If you already write Go, look for the version marks. They show what has changed
since generics arrived in Go 1.18.

The baseline is Go 1.27, and features of version 1.28 are marked. One invented
food delivery platform grows through the chapters, together with a small library
that we take out of it, publish, and have to live with.

## Start here

- [The premise and the setup](./premise-and-setup.md)

## Part I: The language, fast

- [Values, types and control flow](./values-types-control-flow.md)
- [Slices, maps and strings](./slices-maps-strings.md)
- [Structs, methods and interfaces](./structs-methods-interfaces.md)
- [Errors](./errors.md)
- [Generics](./generics.md)
- [Iterators](./iterators.md)
- [Packages and project layout](./packages-and-layout.md)

## Part II: Concurrency

- [Goroutines, channels and select](./goroutines-channels-select.md)
- [sync, atomics and the memory model](./sync-and-memory-model.md)
- [Context, cancellation and concurrency patterns](./context-and-patterns.md)

## Part III: Modules and publishing

- [Modules, version selection and toolchains](./modules-and-versions.md)
- [Living with dependencies](./living-with-dependencies.md)
- [Designing and publishing a library](./publishing-a-library.md)
- [Releasing programs](./releasing-programs.md)

## Part IV: The standard library at work

- [Files and streams](./files-and-streams.md)
- [JSON and other encodings](./json-and-encodings.md)
- [HTTP servers and clients](./http-servers-and-clients.md)
- [Databases](./databases.md)
- [Command-line tools and configuration](./command-line-and-config.md)
- [Logs, metrics and traces](./logs-metrics-traces.md)

## Part V: Code that lasts

- [Testing](./testing.md)
- [Fuzzing, benchmarks and concurrent tests](./fuzzing-benchmarks-synctest.md)
- [Patterns, idioms and anti-patterns](./patterns-and-antipatterns.md)
- [Architecture of a service](./architecture.md)
- [Security](./security.md)

## Part VI: Inside Go

- [Scheduler, memory and garbage collector](./inside-go.md)
- [Profiling and performance](./profiling-and-performance.md)
- [Reflection, code generation, unsafe and cgo](./reflection-codegen-unsafe-cgo.md)

## Part VII: Production

- [Building, shipping and running](./building-shipping-running.md)
- [One order](./capstone.md)

## Appendices

- [Solutions](./solutions.md)
- [Cheat sheets](./cheat-sheets.md)
- [What each version added](./version-history.md)
- [Library decision matrix](./library-matrix.md)
- [Annotated files](./annotated-files.md)
- [Glossary](./glossary.md)
- [Bibliography](./bibliography.md)
