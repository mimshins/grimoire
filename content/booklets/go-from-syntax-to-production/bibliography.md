---
title: Bibliography
summary:
  The books, papers, talks, and posts worth an evening, and then the manuals and
  package pages the chapters cite.
type: appendix
status: reviewed
tags: [go, reference]
last-verified: 2026-12-30
chapter: G
---

# Bibliography

Much of the best writing about Go is on the project's own blog, by the people
who made the thing they're writing about. So this list has few books and a lot
of posts. Pick by the title, or by the chapter you liked.

After those come the manuals and package pages, with titles only. The numbers in
parentheses are chapters. Source files, issues, releases, and vulnerability
reports aren't here. They're in the "Sources" of the chapters, with the version
we read.

## Books

- Alan A. A. Donovan and Brian W. Kernighan,
  [_The Go Programming Language_](https://www.gopl.io/), Addison-Wesley, 2015.
  Read it for how it explains things. Modules and generics came later.
  _Chapter 0._
- Google's _Site Reliability Engineering_, O'Reilly, 2016, is free online, and
  we used three chapters.
  [_Monitoring Distributed Systems_](https://sre.google/sre-book/monitoring-distributed-systems/),
  by Rob Ewaschuk, has a team that switched off its alerts to get some work
  done. [_Handling Overload_](https://sre.google/sre-book/handling-overload/),
  by Alejandro Forero Cuervo, will talk you out of measuring load in requests
  per second.
  [_Addressing Cascading Failures_](https://sre.google/sre-book/addressing-cascading-failures/),
  by Mike Ulrich, is for the week after your first one. _Chapters 20, 23._
- _The Site Reliability Workbook_, 2018, is its sequel. Read
  [_Canarying Releases_](https://sre.google/workbook/canarying-releases/), by
  Alec Warner and Štěpán Davidovič, before you decide how many customers should
  meet a new version first. _Chapter 29._
- Eric Evans,
  [_Domain-Driven Design Reference_](https://www.domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf), 2015.
  The author's own summary of his patterns, about a page for each. Enough to
  follow most meetings. _Chapter 24._

## Papers

- D. L. Parnas,
  [_On the Criteria To Be Used in Decomposing Systems into Modules_](https://wstomv.win.tue.nl/edu/2ip30/references/criteria_for_modularization.pdf),
  Communications of the ACM 15(12), 1972. He cuts one small program in two ways
  and then asks what a change would cost in each. Six pages. _Chapter 24._
- Donald E. Knuth,
  [_Structured Programming with go to Statements_](https://doi.org/10.1145/356635.356640),
  ACM Computing Surveys 6(4), 1974. The remark about premature optimization is
  on page 268, along with the sentences that people leave out when they quote
  it. _Chapter 27._
- Tengfei Tu, Xiaoyu Liu, Linhai Song, and Yiying Zhang,
  [_Understanding Real-World Concurrency Bugs in Go_](https://songlh.github.io/paper/go-study.pdf),
  ASPLOS, 2019. They collected 171 bugs from programs like Docker and
  Kubernetes. More than half came from Go's own ways of doing things, channels
  included. _Chapter 8._
- Georgian-Vlad Saioc, I-Ting Angelina Lee, Anders Møller, and Milind Chabbi,
  [_Dynamic Partial Deadlock Detection and Recovery via Garbage Collection_](https://dl.acm.org/doi/10.1145/3676641.3715990),
  ASPLOS, 2025. How a garbage collector can find goroutines that nobody will
  ever wake. _Chapter 10._

## Talks

- Rob Pike, [_Go Proverbs_](https://go-proverbs.github.io/), from
  Gopherfest, 2015. The list takes a minute to read. The arguments about it take
  longer. _Chapters 13, 28._
- Russ Cox,
  [_Codebase Refactoring (with help from Go)_](https://go.dev/talks/2016/refactor.article),
  from GothamGo, 2016. How to move a type that half a company uses, when they
  can't all change on the same day. _Chapter 24._
- Rick Hudson,
  [_Getting to Go: The Journey of Go's Garbage Collector_](https://go.dev/blog/ismmkeynote),
  from ISMM, 2018. A transcript, with the ideas that failed left in.
  _Chapter 26._

## Posts about the language

- Rob Pike, [_Constants_](https://go.dev/blog/constants), 2014, and
  [_Go's Declaration Syntax_](https://go.dev/blog/declaration-syntax), 2010. Two
  oddities of the first week, explained by somebody who was in the room.
  _Chapter 1._
- David Chase and Russ Cox,
  [_Fixing For Loops in Go 1.22_](https://go.dev/blog/loopvar-preview), 2023.
  They changed what a loop means in a language that promises not to change.
  _Chapter 1._
- Rob Pike,
  [_Arrays, slices (and strings): The mechanics of 'append'_](https://go.dev/blog/slices),
  and
  [_Strings, bytes, runes and characters in Go_](https://go.dev/blog/strings),
  both 2013. If `append` or a `rune` still surprises you, read them in this
  order. _Chapter 2._
- Valentin Deleplace,
  [_Robust generic functions on slices_](https://go.dev/blog/generic-slice-functions), 2024.
  What should happen to the end of a slice after you delete from the middle?
  _Chapter 2._
- Russ Cox,
  [_Go Data Structures: Interfaces_](https://research.swtch.com/interfaces),
  2009, and Rob Pike,
  [_The Laws of Reflection_](https://go.dev/blog/laws-of-reflection), 2011. The
  same two words in memory, drawn by one and put to work by the other. _Chapters
  3, 28._
- Rob Pike, [_Errors are values_](https://go.dev/blog/errors-are-values), 2015,
  shows that an error can wait until you're ready for it. Damien Neil and
  Jonathan Amsterdam,
  [_Working with Errors in Go 1.13_](https://go.dev/blog/go1.13-errors), 2019,
  is where wrapping came in. _Chapter 4._
- Robert Griesemer,
  [_[ On | No ] syntactic support for error handling_](https://go.dev/blog/error-syntax), 2025.
  Send it to whoever proposes a `try` for Go. It has been proposed. _Chapter 4._
- Ian Lance Taylor,
  [_When To Use Generics_](https://go.dev/blog/when-generics), 2022. Read this
  one before you type a square bracket. _Chapter 5._
- Robert Griesemer,
  [_All your comparable types_](https://go.dev/blog/comparable), 2023, and Axel
  Wagner, [_Generic interfaces_](https://go.dev/blog/generic-interfaces), 2025.
  For the evening when a constraint won't do what you want. _Chapter 5._
- Mark Freeman, [_Generic Methods_](https://go.dev/blog/generic-methods), 2026.
  The Go team had said no to these, and explains what changed its mind.
  _Chapter 5._
- Ian Lance Taylor,
  [_Range Over Function Types_](https://go.dev/blog/range-functions), 2024. The
  tour of iterators from the inside. _Chapter 6._
- Russ Cox, [_Coroutines for Go_](https://research.swtch.com/coro), 2023, and
  Julien Cretel,
  [_Pure vs. impure iterators in Go_](https://jub0bs.com/posts/2025-05-29-pure-vs-impure-iterators-in-go/), 2025.
  One asks what a language gains from coroutines, the other what the
  documentation should have called its iterators. _Chapter 6._
- Sameer Ajmani, [_Package names_](https://go.dev/blog/package-names), 2015.
  Open it before you create `common`. _Chapter 7._
- Alan Donovan,
  [_Using go fix to modernize Go code_](https://go.dev/blog/gofix), and
  [_//go:fix inline and the source-level inliner_](https://go.dev/blog/inliner),
  both 2026. The second is a long list of ways to break a program while tidying
  it. _Chapters 7, 13._

## Posts about concurrency

- Sameer Ajmani,
  [_Go Concurrency Patterns: Pipelines and cancellation_](https://go.dev/blog/pipelines), 2014.
  If you read one post about channels, make it this one. _Chapters 8, 10._
- Andrew Gerrand,
  [_Go Concurrency Patterns: Timing out, moving on_](https://go.dev/blog/concurrency-timeouts), 2010.
  Short enough for the tram. _Chapter 8._
- Russ Cox, [_Hardware Memory Models_](https://research.swtch.com/hwmm) and
  [_Updating the Go Memory Model_](https://research.swtch.com/gomm), both 2021.
  The first explains what processors do behind your back, and the second what Go
  promises all the same. _Chapter 9._
- Jean Barkhuysen and Matt T. Proud,
  [_Contexts and structs_](https://go.dev/blog/context-and-structs), 2021. Why a
  context doesn't belong in a field, and the one good excuse. _Chapter 10._
- Vlad Saioc,
  [_Goroutine Leak Profiles_](https://go.dev/blog/goroutine-leak-profiles), 2026.
  The research paper above, turned into something you can run. _Chapter 10._
- Damien Neil,
  [_Testing Time (and other asynchronicities)_](https://go.dev/blog/testing-time), 2025.
  He starts with the slow test and the flaky one that we've all written.
  _Chapter 22._

## Posts about modules and releases

- Russ Cox,
  [_Our Software Dependency Problem_](https://research.swtch.com/deps), 2019.
  Half essay, half checklist. The checklist is what you'll come back for.
  _Chapters 0, 12._
- Russ Cox, [_Minimal Version Selection_](https://research.swtch.com/vgo-mvs)
  and [_Semantic Import Versioning_](https://research.swtch.com/vgo-import),
  both 2018. The two decisions about modules that people argue with most, by the
  man who made them. _Chapters 11, 13._
- Russ Cox,
  [_Backward Compatibility, Go 1.21, and Go 2_](https://go.dev/blog/compat), 2023.
  A catalog of harmless changes that broke somebody. _Chapter 11._
- Filippo Valsorda,
  [_How Go Mitigates Supply Chain Attacks_](https://go.dev/blog/supply-chain), 2022.
  Then Kirill Boychenko,
  [_Go Supply Chain Attack: Malicious Package Exploits Go Module Proxy Caching for Persistence_](https://socket.dev/blog/malicious-package-exploits-go-module-proxy-caching-for-persistence),
  Socket, 2025, about one that got through anyway, by sounding like another
  package. _Chapters 11, 12._
- Filippo Valsorda,
  [_Turn Dependabot Off_](https://words.filippo.io/dependabot/), 2026. He
  follows one advisory that concerned almost nobody, and counts who was told to
  act. We don't quite agree with him, and he may be right. _Chapter 12._
- Jean Barkhuysen and Jonathan Amsterdam,
  [_Keeping Your Modules Compatible_](https://go.dev/blog/module-compatibility), 2020.
  Read it while your library still has no users. _Chapter 13._
- Russ Cox,
  [_Perfectly Reproducible, Verified Go Toolchains_](https://go.dev/blog/rebuild), 2023.
  It reads like a detective story in which every suspect is a timestamp or a C
  compiler. _Chapter 14._

## Posts about services

- Damien Neil,
  [_Traversal-resistant file APIs_](https://go.dev/blog/osroot), 2025. You'll
  look differently at every `filepath.Join` you've written. _Chapter 15._
- Michael Pratt, Joe Tsai, and others,
  [_A new Go API for JSON_](https://go.dev/blog/jsonv2), 2026. Fifteen years of
  small regrets about a package that everybody uses. _Chapter 16._
- Russ Cox,
  [_Command PATH security in Go_](https://go.dev/blog/path-security), 2021. An
  old habit of Windows let `go get` run somebody else's program. _Chapter 19._
- Jonathan Amsterdam,
  [_Structured Logging with slog_](https://go.dev/blog/slog), 2023, and Carlos
  Amedee and Michael Knyszek,
  [_Flight Recorder in Go 1.25_](https://go.dev/blog/flight-recorder), 2025. The
  first has the reasons behind a design, the second a slow server and how they
  caught it. _Chapter 20._
- John Micco,
  [_Flaky Tests at Google and How We Mitigate Them_](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html), 2016.
  It's a comfort to see the numbers of a company with more money than yours.
  _Chapter 21._
- Martin Fowler,
  [_Mocks Aren't Stubs_](https://martinfowler.com/articles/mocksArentStubs.html), 2007.
  Afterward you'll know which side you were already on. _Chapter 21._
- Marc Brooker,
  [_Exponential Backoff and Jitter_](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/),
  2015, and
  [_Timeouts, retries, and backoff with jitter_](https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter), 2019.
  Look at the graphs in the first. The second is what he'd learned four years
  later. _Chapter 23._
- Rob Pike,
  [_Self-referential functions and the design of options_](https://commandcenter.blogspot.com/2014/01/self-referential-functions-and-design.html),
  and Dave Cheney,
  [_Functional options for friendly APIs_](https://dave.cheney.net/2014/10/17/functional-options-for-friendly-apis),
  both 2014. The idea in January, and the case for it in October. _Chapter 23._
- Alistair Cockburn,
  [_Hexagonal architecture_](https://alistair.cockburn.us/hexagonal-architecture), 2005.
  Go to the source before you draw a hexagon on a whiteboard. _Chapter 24._
- Martin Fowler,
  [_Monolith First_](https://martinfowler.com/bliki/MonolithFirst.html), 2015,
  and
  [_Strangler Fig_](https://martinfowler.com/bliki/StranglerFigApplication.html), 2024.
  One page on how to start, and one on how to get out again. _Chapter 24._
- Robert van Gent,
  [_Compile-time Dependency Injection With Go Cloud's Wire_](https://go.dev/blog/wire), 2018.
  The best case for a tool that we decided against. _Chapter 24._
- Danilo Sato,
  [_Parallel Change_](https://martinfowler.com/bliki/ParallelChange.html), 2014,
  and Pete Hodgson,
  [_Feature Toggles_](https://martinfowler.com/articles/feature-toggles.html), 2017.
  One page and one long article, on changing a thing that people are using.
  _Chapters 24, 29._

## Posts about the runtime and speed

- Michael Knyszek and Austin Clements,
  [_The Green Tea Garbage Collector_](https://go.dev/blog/greenteagc), 2025.
  Open it in a browser with JavaScript, because it has slides that walk through
  a collection. _Chapter 26._
- Michael Pratt,
  [_Faster Go maps with Swiss Tables_](https://go.dev/blog/swisstable), 2025. It
  begins in 1953 and explains why Go couldn't copy the design as it was.
  _Chapter 26._
- Keith Randall,
  [_Allocating on the Stack_](https://go.dev/blog/allocation-optimizations), 2026.
  A small loop with an `append` in it, getting cheaper from release to release.
  _Chapter 26._
- Michael Knyszek,
  [_From unique to cleanups and weak: new low-level tools for efficiency_](https://go.dev/blog/cleanups-and-weak), 2025.
  You'll need this about once in a career. _Chapter 26._
- Michael Pratt and Carlos Amedee,
  [_Container-aware GOMAXPROCS_](https://go.dev/blog/container-aware-gomaxprocs), 2025.
  Ten minutes that may explain a service that stutters. _Chapters 26, 29._
- Russ Cox, [_Profiling Go Programs_](https://go.dev/blog/pprof), 2011, updated
  by Shenghou Ma in 2013. Go had lost a benchmark, and he finds out why, one
  profile at a time. _Chapter 27._
- Brendan Gregg,
  [_Flame Graphs_](https://www.brendangregg.com/flamegraphs.html). He invented
  them for a slow MySQL, and the page has every variation since. _Chapter 27._
- Dave Cheney,
  [_cgo is not Go_](https://dave.cheney.net/2016/01/18/cgo-is-not-go), 2016,
  against, and Andrew Kelley,
  [_zig cc: a Powerful Drop-In Replacement for GCC/Clang_](https://andrewkelley.me/post/zig-cc-powerful-drop-in-replacement-gcc-clang.html),
  2020, for those who have to do it anyway. _Chapter 28._

## Long pages to come back to

- [_The Go Memory Model_](https://go.dev/ref/mem), 2022. Its advice at the top
  is to write programs that don't need it. _Chapters 2, 9._
- Aanand Prasad, Ben Firshman, Carl Tashian, and Eva Parish,
  [_Command Line Interface Guidelines_](https://clig.dev/). What a program owes
  the person who typed its name. _Chapter 19._
- Adam Wiggins, [_The Twelve-Factor App_](https://12factor.net/), last updated
  in 2017. Twelve short pages. You'll disagree with two of them, and it's worth
  finding out which. _Chapter 19._
- [_A Guide to the Go Garbage Collector_](https://go.dev/doc/gc-guide). It has
  pictures with sliders, which beat a week of trying settings in production.
  _Chapters 26, 27, 29._

## The Go project

The addresses lead to the current version. Where a chapter needs an exact one,
its "Sources" name it.

- **Release notes**: [Go 1](https://go.dev/doc/go1) (2),
  [1.6](https://go.dev/doc/go1.6) (2), [1.9](https://go.dev/doc/go1.9) (24),
  [1.12](https://go.dev/doc/go1.12) (2), [1.14](https://go.dev/doc/go1.14) (28),
  [1.15](https://go.dev/doc/go1.15) (21), [1.18](https://go.dev/doc/go1.18) (5,
  14, 22), [1.19](https://go.dev/doc/go1.19) (7, 9, 26),
  [1.20](https://go.dev/doc/go1.20) (4, 5, 11, 14),
  [1.21](https://go.dev/doc/go1.21) (5, 11, 28),
  [1.22](https://go.dev/doc/go1.22) (0, 1, 5, 12, 17, 21),
  [1.23](https://go.dev/doc/go1.23) (6, 10, 28),
  [1.24](https://go.dev/doc/go1.24) (7, 9, 12, 14, 21, 25, 28),
  [1.25](https://go.dev/doc/go1.25) (1, 7, 9, 11, 12, 22, 26, 28),
  [1.26](https://go.dev/doc/go1.26) (1, 5, 6, 7, 10, 19, 20, 22, 23, 25, 26, 27,
  28), [1.27](https://go.dev/doc/go1.27) (0, 3, 4, 5, 6, 7, 8, 9, 11, 12, 16,
  17, 18, 27, 28), [1.28 (draft)](https://tip.golang.org/doc/go1.28) (0, 1, 2,
  5, 6, 7, 9, 11, 12, 14, 15, 17, 18, 19, 22, 25, 27, 28).
- **Modules and versions**: [_About pkg.go.dev_](https://pkg.go.dev/about) (13),
  [_Developing a major version update_](https://go.dev/doc/modules/major-version)
  (13), [_Go 1 and the Future of Go Programs_](https://go.dev/doc/go1compat) (0,
  13),
  [_Go Module Mirror, Index, and Checksum Database_](https://proxy.golang.org/)
  (13), [_Go Modules Reference_](https://go.dev/ref/mod) (11, 12, 13, 14),
  [_Go Toolchains_](https://go.dev/doc/toolchain) (0, 11),
  [_Go, Backwards Compatibility, and GODEBUG_](https://go.dev/doc/godebug) (11,
  27), [_Keep a Changelog 1.1.0_](https://keepachangelog.com/en/1.1.0/) (14),
  [_License Disclaimer_](https://pkg.go.dev/license-policy) (13),
  [_Managing module source_](https://go.dev/doc/modules/managing-source) (12),
  [_Module release and versioning workflow_](https://go.dev/doc/modules/release-workflow)
  (13), [_Module version numbering_](https://go.dev/doc/modules/version-numbers)
  (13), [_Organizing a Go module_](https://go.dev/doc/modules/layout) (7),
  [_Publishing a module_](https://go.dev/doc/modules/publishing) (13),
  [_Release History_](https://go.dev/doc/devel/release) (0, 13),
  [_Semantic Versioning 2.0.0_](https://semver.org/) (14).
- **Reference and guides**:
  [_A Guide to Writing slog Handlers_](https://go.dev/s/slog-handler-guide)
  (20), [_A Quick Guide to Go's Assembler_](https://go.dev/doc/asm) (27),
  [_A Tour of Go_](https://go.dev/tour/) (0),
  [_A Tour of Go: Range and Close_](https://go.dev/tour/concurrency/4) (8),
  [_Accessing relational databases_](https://go.dev/doc/database/) (18),
  [_Avoiding SQL injection risk_](https://go.dev/doc/database/sql-injection)
  (18, 25),
  [_Canceling in-progress operations_](https://go.dev/doc/database/cancel-operations)
  (10),
  [_Coverage profiling support for integration tests_](https://go.dev/doc/build-cover)
  (21), [_Data Race Detector_](https://go.dev/doc/articles/race_detector) (0, 9,
  22), [_Diagnostics_](https://go.dev/doc/diagnostics) (27),
  [_Effective Go_](https://go.dev/doc/effective_go) (7, 8),
  [_encoding/json/v2 Migration Guide_](https://go.dev/doc/jsonv2-migration)
  (16), [_FIPS 140-3 Compliance_](https://go.dev/doc/security/fips140) (25),
  [_Frequently Asked Questions_](https://go.dev/doc/faq) (0, 1, 3, 4, 5, 8, 21),
  [_Go Doc Comments_](https://go.dev/doc/comment) (7, 13),
  [_Go Fuzzing_](https://go.dev/doc/security/fuzz/) (22),
  [_Gopls: Analyzers_](https://go.dev/gopls/analyzers) (1),
  [_Gopls: The language server for Go_](https://go.dev/gopls/) (0),
  [_Managing connections_](https://go.dev/doc/database/manage-connections) (18),
  [_Profile-guided optimization_](https://go.dev/doc/pgo) (27),
  [_The Go Programming Language Specification_](https://go.dev/ref/spec) (1, 2,
  3, 4, 5, 6, 7, 8, 22, 24),
  [_Tutorial: Getting started with fuzzing_](https://go.dev/doc/tutorial/fuzz)
  (22).
- **The rest of the Go Blog**:
  [_Deconstructing Type Parameters_](https://go.dev/blog/deconstructing-type-parameters)
  (5),
  [_Defer, Panic, and Recover_](https://go.dev/blog/defer-panic-and-recover)
  (4), [_Generating code_](https://go.dev/blog/generate) (28),
  [_Get familiar with workspaces_](https://go.dev/blog/get-familiar-with-workspaces)
  (12), [_Go 1.27 is released_](https://go.dev/blog/go1.27) (5),
  [_Go maps in action_](https://go.dev/blog/maps) (2),
  [_Go Modules: v2 and Beyond_](https://go.dev/blog/v2-go-modules) (13),
  [_Go Slices: usage and internals_](https://go.dev/blog/slices-intro) (2),
  [_Introducing the Go Race Detector_](https://go.dev/blog/race-detector) (9),
  [_Module Mirror and Checksum Database Launched_](https://go.dev/blog/module-mirror-launch)
  (11),
  [_More powerful Go execution traces_](https://go.dev/blog/execution-traces-2024)
  (20, 27),
  [_More predictable benchmarking with testing.B.Loop_](https://go.dev/blog/testing-b-loop)
  (22), [_Testable Examples in Go_](https://go.dev/blog/examples) (13),
  [_The cover story_](https://go.dev/blog/cover) (21),
  [_The Go Blog_](https://go.dev/blog/) (30),
  [_Using Subtests and Sub-benchmarks_](https://go.dev/blog/subtests) (21),
  [_What's in an (Alias) Name?_](https://go.dev/blog/alias-names) (5).
- **Wiki pages and design documents**:
  [_Compiler And Runtime Optimizations_](https://go.dev/wiki/CompilerOptimizations)
  (28),
  [_Go 1.18 Implementation of Generics via Dictionaries and Gcshape Stenciling_](https://go.googlesource.com/proposal/+/refs/heads/master/design/generics-implementation-dictionaries-go1.18.md)
  (5), [_Go Code Review Comments_](https://go.dev/wiki/CodeReviewComments) (3,
  4, 7, 8, 30), [_Go Test Comments_](https://go.dev/wiki/TestComments) (21),
  [_Go Wiki_](https://go.dev/wiki/) (30),
  [_LoopvarExperiment_](https://go.dev/wiki/LoopvarExperiment) (1),
  [_Minimum requirements_](https://go.dev/wiki/MinimumRequirements) (14),
  [_Non-cooperative goroutine preemption_](https://go.googlesource.com/proposal/+/master/design/24543-non-cooperative-preemption.md)
  (26), [_Porting policy_](https://go.dev/wiki/PortingPolicy) (14),
  [_Proposal: Goroutine leak detection via garbage collection_](https://go.googlesource.com/proposal/+/master/design/74609-goroutine-leak-detection-gc.md)
  (10), [_Use a sync.Mutex or a channel?_](https://go.dev/wiki/MutexOrChannel)
  (8).

## Package pages

- **Standard library**: [`archive/tar`](https://pkg.go.dev/archive/tar) (15),
  [`bufio`](https://pkg.go.dev/bufio) (4, 7, 15),
  [`cmp`](https://pkg.go.dev/cmp) (23),
  [`compress/gzip`](https://pkg.go.dev/compress/gzip) (15),
  [`context`](https://pkg.go.dev/context) (10),
  [`crypto/rand`](https://pkg.go.dev/crypto/rand) (25),
  [`crypto/subtle`](https://pkg.go.dev/crypto/subtle) (25),
  [`crypto/tls`](https://pkg.go.dev/crypto/tls) (25),
  [`database/sql`](https://pkg.go.dev/database/sql) (18),
  [`embed`](https://pkg.go.dev/embed) (15),
  [`encoding`](https://pkg.go.dev/encoding) (16),
  [`encoding/base64`](https://pkg.go.dev/encoding/base64) (16),
  [`encoding/gob`](https://pkg.go.dev/encoding/gob) (16),
  [`encoding/json`](https://pkg.go.dev/encoding/json) (16),
  [`encoding/json/jsontext`](https://pkg.go.dev/encoding/json/jsontext) (16),
  [`encoding/json/v2`](https://pkg.go.dev/encoding/json/v2) (16, 23),
  [`encoding/xml`](https://pkg.go.dev/encoding/xml) (16),
  [`errors`](https://pkg.go.dev/errors) (4),
  [`expvar`](https://pkg.go.dev/expvar) (20), [`flag`](https://pkg.go.dev/flag)
  (19), [`fmt`](https://pkg.go.dev/fmt) (3),
  [`go/parser`](https://pkg.go.dev/go/parser) (28),
  [`html/template`](https://pkg.go.dev/html/template) (12, 25),
  [`io`](https://pkg.go.dev/io) (15), [`io/fs`](https://pkg.go.dev/io/fs) (15),
  [`iter`](https://pkg.go.dev/iter) (6), [`log`](https://pkg.go.dev/log) (1, 4),
  [`log/slog`](https://pkg.go.dev/log/slog) (20, 23),
  [`math/bits`](https://pkg.go.dev/math/bits) (13),
  [`net`](https://pkg.go.dev/net) (14, 27),
  [`net/http`](https://pkg.go.dev/net/http) (3, 4, 9, 10, 14, 15, 17, 23, 29),
  [`net/http/httptest`](https://pkg.go.dev/net/http/httptest) (22),
  [`net/http/pprof`](https://pkg.go.dev/net/http/pprof) (17, 20),
  [`net/netip`](https://pkg.go.dev/net/netip) (25),
  [`os`](https://pkg.go.dev/os) (1, 4, 15, 19),
  [`os/exec`](https://pkg.go.dev/os/exec) (10, 19),
  [`os/signal`](https://pkg.go.dev/os/signal) (8, 10, 19),
  [`reflect`](https://pkg.go.dev/reflect) (28),
  [`regexp`](https://pkg.go.dev/regexp) (4),
  [`runtime`](https://pkg.go.dev/runtime) (7, 27),
  [`runtime/debug`](https://pkg.go.dev/runtime/debug) (14, 27),
  [`runtime/trace`](https://pkg.go.dev/runtime/trace) (20),
  [`slices`](https://pkg.go.dev/slices) (2),
  [`strconv`](https://pkg.go.dev/strconv) (22),
  [`strings`](https://pkg.go.dev/strings) (6), [`sync`](https://pkg.go.dev/sync)
  (3, 9), [`sync/atomic`](https://pkg.go.dev/sync/atomic) (9),
  [`testing`](https://pkg.go.dev/testing) (19, 21, 22),
  [`testing/iotest`](https://pkg.go.dev/testing/iotest) (15),
  [`testing/slogtest`](https://pkg.go.dev/testing/slogtest) (21),
  [`testing/synctest`](https://pkg.go.dev/testing/synctest) (22),
  [`text/tabwriter`](https://pkg.go.dev/text/tabwriter) (19),
  [`time`](https://pkg.go.dev/time) (1, 3, 8, 10, 16, 29),
  [`time/tzdata`](https://pkg.go.dev/time/tzdata) (14),
  [`unsafe`](https://pkg.go.dev/unsafe) (28), [`uuid`](https://pkg.go.dev/uuid)
  (12).
- **Commands**: [`cmd/cgo`](https://pkg.go.dev/cmd/cgo) (14, 28),
  [`cmd/compile`](https://pkg.go.dev/cmd/compile) (24),
  [`cmd/go`](https://pkg.go.dev/cmd/go) (1, 3, 7, 9, 12, 14, 21, 22, 28),
  [`cmd/gofmt`](https://pkg.go.dev/cmd/gofmt) (7),
  [`cmd/link`](https://pkg.go.dev/cmd/link) (14),
  [`cmd/vet`](https://pkg.go.dev/cmd/vet) (0, 20).
- **Packages from elsewhere**:
  [`github.com/cenkalti/backoff/v7`](https://pkg.go.dev/github.com/cenkalti/backoff/v7@v7.1.5)
  (23),
  [`github.com/coder/websocket`](https://pkg.go.dev/github.com/coder/websocket@v1.8.17)
  (17),
  [`github.com/ebitengine/purego`](https://pkg.go.dev/github.com/ebitengine/purego)
  (28),
  [`github.com/go-playground/validator/v10`](https://pkg.go.dev/github.com/go-playground/validator/v10@v10.30.6)
  (16),
  [`github.com/google/go-cmp/cmp`](https://pkg.go.dev/github.com/google/go-cmp@v0.7.0/cmp)
  (21),
  [`github.com/google/uuid`](https://pkg.go.dev/github.com/google/uuid@v1.6.0)
  (12),
  [`github.com/gorilla/websocket`](https://pkg.go.dev/github.com/gorilla/websocket@v1.5.3)
  (17),
  [`github.com/jackc/pgx/v5`](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1)
  (18),
  [`github.com/jackc/pgx/v5/pgconn`](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgconn)
  (18),
  [`github.com/jackc/pgx/v5/pgxpool`](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/pgxpool)
  (18, 29),
  [`github.com/jackc/pgx/v5/stdlib`](https://pkg.go.dev/github.com/jackc/pgx/v5@v5.14.1/stdlib)
  (18),
  [`github.com/mattn/go-sqlite3`](https://pkg.go.dev/github.com/mattn/go-sqlite3)
  (28),
  [`github.com/nishanths/exhaustive/passes/exhaustive`](https://pkg.go.dev/github.com/nishanths/exhaustive/passes/exhaustive)
  (3),
  [`github.com/tetratelabs/wazero`](https://pkg.go.dev/github.com/tetratelabs/wazero)
  (28),
  [`golang.org/x/exp/cmd/gorelease`](https://pkg.go.dev/golang.org/x/exp/cmd/gorelease)
  (13),
  [`golang.org/x/mod/zip`](https://pkg.go.dev/golang.org/x/mod@v0.44.0/zip)
  (13),
  [`golang.org/x/perf/cmd/benchstat`](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat)
  (22, 27),
  [`golang.org/x/sync/errgroup`](https://pkg.go.dev/golang.org/x/sync@v0.25.0/errgroup)
  (10),
  [`golang.org/x/sync/semaphore`](https://pkg.go.dev/golang.org/x/sync@v0.25.0/semaphore)
  (10),
  [`golang.org/x/time/rate`](https://pkg.go.dev/golang.org/x/time@v0.16.0/rate)
  (10, 23),
  [`golang.org/x/tools/cmd/goimports`](https://pkg.go.dev/golang.org/x/tools/cmd/goimports)
  (7),
  [`golang.org/x/tools/cmd/stringer`](https://pkg.go.dev/golang.org/x/tools/cmd/stringer)
  (28),
  [`golang.org/x/tools/go/analysis/passes/composite`](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/composite)
  (3),
  [`golang.org/x/tools/go/analysis/passes/modernize`](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/modernize)
  (4, 6),
  [`golang.org/x/vuln/cmd/govulncheck`](https://pkg.go.dev/golang.org/x/vuln/cmd/govulncheck)
  (14),
  [`google.golang.org/protobuf/encoding/protojson`](https://pkg.go.dev/google.golang.org/protobuf@v1.36.12/encoding/protojson)
  (16),
  [`go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp`](https://pkg.go.dev/go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp)
  (20),
  [`go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp`](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp)
  (20),
  [`go.opentelemetry.io/otel/exporters/stdout/stdouttrace`](https://pkg.go.dev/go.opentelemetry.io/otel/exporters/stdout/stdouttrace)
  (20),
  [`go.opentelemetry.io/otel/sdk/metric`](https://pkg.go.dev/go.opentelemetry.io/otel/sdk/metric)
  (20), [`go.uber.org/fx`](https://pkg.go.dev/go.uber.org/fx) (24),
  [`go.uber.org/multierr`](https://pkg.go.dev/go.uber.org/multierr) (4),
  [`go.uber.org/zap/exp/zapslog`](https://pkg.go.dev/go.uber.org/zap/exp/zapslog)
  (20), [`modernc.org/sqlite`](https://pkg.go.dev/modernc.org/sqlite) (28).

## Everything else

- **Linters and style guides**:
  [_depguard_](https://github.com/OpenPeeDeeP/depguard) (24),
  [_Go Style Best Practices_](https://google.github.io/styleguide/go/best-practices)
  (4, 23),
  [_Go Style Decisions_](https://google.github.io/styleguide/go/decisions) (23),
  [_gofumpt_](https://github.com/mvdan/gofumpt) (7),
  [_golangci-lint: Configuration File_](https://golangci-lint.run/docs/configuration/file/)
  (7, 28),
  [_golangci-lint: False Positives_](https://golangci-lint.run/docs/linters/false-positives/)
  (7),
  [_golangci-lint: Local Installation_](https://golangci-lint.run/docs/welcome/install/local/)
  (7, 12),
  [_golangci-lint: Settings_](https://golangci-lint.run/docs/linters/configuration/)
  (7), [_golint_](https://github.com/golang/lint) (7),
  [_Standard Go Project Layout_](https://github.com/golang-standards/project-layout)
  (7), [_Staticcheck: Checks_](https://staticcheck.dev/docs/checks/) (1, 7, 13),
  [_Staticcheck: Configuration_](https://staticcheck.dev/docs/configuration/)
  (7),
  [_Uber Go Style Guide_](https://github.com/uber-go/guide/blob/master/style.md)
  (1, 2, 3, 4, 7, 8, 9, 10, 16, 19, 21, 23, 27).
- **Libraries and tools**:
  [_actions/checkout_](https://github.com/actions/checkout) (14),
  [_automaxprocs v1.6.0_](https://github.com/uber-go/automaxprocs/tree/v1.6.0)
  (27),
  [_automemlimit v1.0.2_](https://github.com/KimMachineGun/automemlimit/tree/v1.0.2)
  (27),
  [_bojanz/currency_](https://github.com/bojanz/currency/blob/v1.5.1/README.md)
  (13), [_BurntSushi/toml_](https://github.com/BurntSushi/toml/tree/v1.6.0)
  (19),
  [_Checking Go API Compatibility_](https://github.com/golang/exp/blob/master/apidiff/README.md)
  (13), [_chi_](https://github.com/go-chi/chi) (17),
  [_client_golang README_](https://github.com/prometheus/client_golang/blob/v1.25.0/README.md)
  (20), [_cobra_](https://github.com/spf13/cobra/tree/v1.10.2) (19),
  [_Cobra User Guide_](https://github.com/spf13/cobra/blob/v1.10.2/site/content/user_guide.md)
  (19),
  [_"Distroless" Container Images_](https://github.com/GoogleContainerTools/distroless)
  (29),
  [_Docker Official Image: postgres_](https://github.com/docker-library/docs/blob/master/postgres/README.md)
  (18),
  [_Documentation for base, base-nossl and static_](https://github.com/GoogleContainerTools/distroless/blob/main/base/README.md)
  (29), [_Echo_](https://github.com/labstack/echo) (17),
  [_Ent: Quick Introduction_](https://entgo.io/docs/getting-started/) (18),
  [_failsafe-go_](https://github.com/failsafe-go/failsafe-go/tree/v0.9.9) (23),
  [_Failsafe-go changelog_](https://github.com/failsafe-go/failsafe-go/blob/master/CHANGELOG.md)
  (23), [_fasthttp_](https://github.com/valyala/fasthttp/tree/v1.83.0) (17),
  [_Fiber_](https://github.com/gofiber/fiber) (17),
  [_Fx: Application lifecycle_](https://uber-go.github.io/fx/lifecycle.html)
  (24), [_Fx: Container_](https://uber-go.github.io/fx/container.html) (24),
  [_Gin Web Framework_](https://github.com/gin-gonic/gin) (17),
  [_go-json-experiment/json_](https://github.com/go-json-experiment/json/blob/v1.27.2/README.md)
  (16),
  [_go-retryablehttp_](https://github.com/hashicorp/go-retryablehttp/tree/v0.7.8)
  (23), [_go-yaml/yaml_](https://github.com/go-yaml/yaml) (19),
  [_gobreaker_](https://github.com/sony/gobreaker/tree/v2.4.0/v2) (23),
  [_goforj/wire_](https://github.com/goforj/wire) (24),
  [_golang-migrate: FAQ_](https://github.com/golang-migrate/migrate/blob/v4.20.1/FAQ.md)
  (18), [_golang/mock_](https://github.com/golang/mock) (21),
  [_goleak_](https://github.com/uber-go/goleak/tree/v1.3.0) (10),
  [_gomock_](https://github.com/uber-go/mock/tree/v0.6.0) (21),
  [_google/wire_](https://github.com/google/wire) (24),
  [_goose_](https://github.com/pressly/goose/tree/v3.30.2) (18),
  [_GORM: Update_](https://gorm.io/docs/update.html) (18),
  [_mockery: Configuration_](https://vektra.github.io/mockery/latest/configuration/)
  (21),
  [_mockery: Templates_](https://vektra.github.io/mockery/latest/template/)
  (21), [_moq_](https://github.com/matryer/moq/tree/v0.8.1) (21),
  [_opentelemetry-go changelog_](https://github.com/open-telemetry/opentelemetry-go/blob/v1.48.0/CHANGELOG.md)
  (20),
  [_opentelemetry-go-contrib changelog_](https://github.com/open-telemetry/opentelemetry-go-contrib/blob/main/CHANGELOG.md)
  (20),
  [_otelpgx README_](https://github.com/exaring/otelpgx/blob/v0.14.0/README.md)
  (20), [_pkg/errors_](https://github.com/pkg/errors) (4),
  [_pprof documentation_](https://github.com/google/pprof/blob/main/doc/README.md)
  (27), [_retry-go_](https://github.com/avast/retry-go/tree/v5.1.1) (23),
  [_sqlc: Generating code_](https://github.com/sqlc-dev/sqlc/blob/v1.32.0/docs/howto/generate.md)
  (18),
  [_sqlc: Overriding types_](https://github.com/sqlc-dev/sqlc/blob/v1.32.0/docs/howto/overrides.md)
  (18), [_sqlx_](https://github.com/jmoiron/sqlx/tree/v1.4.0) (18),
  [_Standard Webhooks Specification_](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md)
  (25), [_tern_](https://github.com/jackc/tern/blob/v2.4.3/README.markdown)
  (18), [_Testcontainers for Go_](https://golang.testcontainers.org/) (21),
  [_testify_](https://github.com/stretchr/testify/tree/v1.12.1) (21),
  [_The Twelve-Factor App: Config_](https://12factor.net/config) (19),
  [_uber-go/atomic changelog_](https://github.com/uber-go/atomic/blob/master/CHANGELOG.md)
  (9), [_uber-go/dig_](https://github.com/uber-go/dig) (24),
  [_uber-go/fx_](https://github.com/uber-go/fx) (24),
  [_urfave/cli: Migration Guide: v2 to v3_](https://github.com/urfave/cli/blob/v3.17.1/docs/migrate-v2-to-v3.md)
  (19), [_viper_](https://github.com/spf13/viper/tree/v1.21.0) (19),
  [_yaml/go-yaml_](https://github.com/yaml/go-yaml/tree/v4.0.0) (19),
  [_zap README_](https://github.com/uber-go/zap/blob/v1.28.0/README.md) (20),
  [_zerolog README_](https://github.com/rs/zerolog/blob/v1.35.1/README.md) (20).
- **PostgreSQL**:
  [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html) (29),
  [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html)
  (20, 29),
  [_Concurrency Control_](https://www.postgresql.org/docs/18/mvcc.html) (18),
  [_Connections and Authentication_](https://www.postgresql.org/docs/18/runtime-config-connection.html)
  (18, 29),
  [_CREATE INDEX_](https://www.postgresql.org/docs/18/sql-createindex.html) (18,
  29),
  [_Data Consistency Checks at the Application Level_](https://www.postgresql.org/docs/18/applevel-consistency.html)
  (18),
  [_Date/Time Types_](https://www.postgresql.org/docs/18/datatype-datetime.html)
  (3, 18),
  [_Explicit Locking_](https://www.postgresql.org/docs/18/explicit-locking.html)
  (18, 29), [_INSERT_](https://www.postgresql.org/docs/18/sql-insert.html) (25),
  [_Monetary Types_](https://www.postgresql.org/docs/18/datatype-money.html)
  (18), [_PgBouncer: Changelog_](https://www.pgbouncer.org/changelog.html) (18),
  [_PostgreSQL Error Codes_](https://www.postgresql.org/docs/18/errcodes-appendix.html)
  (18), [_psql_](https://www.postgresql.org/docs/18/app-psql.html) (18),
  [_Serialization Failure Handling_](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html)
  (18), [_SET_](https://www.postgresql.org/docs/18/sql-set.html) (29),
  [_System Information Functions_](https://www.postgresql.org/docs/18/functions-info.html)
  (20),
  [_Template Databases_](https://www.postgresql.org/docs/18/manage-ag-templatedbs.html)
  (21),
  [_The Cumulative Statistics System_](https://www.postgresql.org/docs/18/monitoring-stats.html)
  (20),
  [_Transaction Isolation_](https://www.postgresql.org/docs/18/transaction-iso.html)
  (18).
- **Containers and servers**:
  [_Building best practices_](https://docs.docker.com/build/building/best-practices/)
  (29),
  [_Cloud Run: Container runtime contract_](https://docs.cloud.google.com/run/docs/container-contract)
  (29),
  [_Cloud Run: Deploy worker pools to Cloud Run_](https://docs.cloud.google.com/run/docs/deploy-worker-pools)
  (29),
  [_Cloud Run: Configure request timeout for services_](https://docs.cloud.google.com/run/docs/configuring/request-timeout)
  (29),
  [_docker container run_](https://docs.docker.com/reference/cli/docker/container/run/)
  (29),
  [_docker container stop_](https://docs.docker.com/reference/cli/docker/container/stop/)
  (29), [_Docker Engine security_](https://docs.docker.com/engine/security/)
  (25), [_Dockerfile reference_](https://docs.docker.com/reference/dockerfile/)
  (29),
  [_Linux: Control Group v2_](https://docs.kernel.org/admin-guide/cgroup-v2.html)
  (26), [_Linux: IP Sysctl_](https://docs.kernel.org/networking/ip-sysctl.html)
  (17),
  [_Liveness, Readiness, and Startup Probes_](https://kubernetes.io/docs/concepts/workloads/pods/probes/)
  (20, 29),
  [_Manage secrets securely in Docker Compose_](https://docs.docker.com/compose/how-tos/use-secrets/)
  (19),
  [_Module ngx_http_proxy_module_](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
  (17, 29),
  [_Module ngx_http_upstream_module_](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)
  (29),
  [_Multi-stage builds_](https://docs.docker.com/build/building/multi-stage/)
  (29),
  [_Port publishing and mapping_](https://docs.docker.com/engine/network/port-publishing/)
  (18, 29),
  [_systemd.exec_](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)
  (19),
  [_systemd.service_](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
  (29),
  [_Termination of Pods_](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/)
  (29).
- **Releases**:
  [_Cosign: Signing overview_](https://docs.sigstore.dev/cosign/signing/overview/),
  [_GoReleaser: Deprecation notices_](https://goreleaser.com/resources/deprecations/),
  [_GoReleaser: Go_](https://goreleaser.com/customization/builds/builders/go/),
  [_GoReleaser: Homebrew Casks_](https://goreleaser.com/customization/publish/homebrew_casks/),
  [_GoReleaser: Notarize macOS Applications_](https://goreleaser.com/customization/sign/notarize/),
  [_GoReleaser: SBOMs_](https://goreleaser.com/customization/sbom/),
  [_GoReleaser: Signing archives, installers, packages, and checksums_](https://goreleaser.com/customization/sign/sign/),
  [_GoReleaser: Snapshots_](https://goreleaser.com/customization/publish/snapshots/),
  [_GoReleaser: UPX_](https://goreleaser.com/customization/builds/upx/),
  [_Homebrew Cask Cookbook_](https://docs.brew.sh/Cask-Cookbook),
  [_Homebrew: Tap Trust_](https://docs.brew.sh/Tap-Trust),
  [_Homebrew: Taps (Third-Party Repositories)_](https://docs.brew.sh/Taps),
  [_Microsoft Defender SmartScreen_](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/),
  [_Reproducible Builds: Definitions_](https://reproducible-builds.org/docs/definition/),
  [_Safely open apps on your Mac_](https://support.apple.com/en-us/102445),
  [_ssh-keygen(1)_](https://man.openbsd.org/ssh-keygen). All in chapter 14.
- **Telemetry**:
  [_OpenTelemetry: Collector_](https://opentelemetry.io/docs/collector/),
  [_OpenTelemetry: General SDK Configuration_](https://opentelemetry.io/docs/languages/sdk-configuration/general/),
  [_OpenTelemetry: Handling sensitive data_](https://opentelemetry.io/docs/security/handling-sensitive-data/),
  [_OpenTelemetry: Sampling_](https://opentelemetry.io/docs/concepts/sampling/),
  [_Prometheus: Instrumentation_](https://prometheus.io/docs/practices/instrumentation/),
  [_Semantic conventions for HTTP spans_](https://opentelemetry.io/docs/specs/semconv/http/http-spans/),
  [_Semantic conventions for PostgreSQL client operations_](https://opentelemetry.io/docs/specs/semconv/db/postgresql/),
  [_Trace Context_](https://www.w3.org/TR/trace-context/). All in chapter 20.
- **Security and privacy**:
  [_Access instance metadata for an EC2 instance_](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html)
  (25),
  [_API Security Top 10_](https://api-security.owasp.org/editions/2023/en/0x11-t10/)
  (25),
  [_API1:2023 Broken Object Level Authorization_](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)
  (25),
  [_Authentication Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
  (25),
  [_Cross-Site Request Forgery Prevention Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
  (25), [_CSV Injection_](https://community.owasp.org/attacks/CSV_Injection)
  (15), [_CVE-2017-12635_](https://nvd.nist.gov/vuln/detail/CVE-2017-12635)
  (16),
  [_Digital Identity Guidelines: Authentication and Authenticator Management_](https://pages.nist.gov/800-63-4/sp800-63b.html)
  (25), [_GDPR, Article 4_](https://gdpr-info.eu/art-4-gdpr/) (20),
  [_GDPR, Recital 30_](https://gdpr-info.eu/recitals/no-30/) (20),
  [_HTTP Security Response Headers Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)
  (25),
  [_Password Storage Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
  (25),
  [_Retrieve security credentials from instance metadata_](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-metadata-security-credentials.html)
  (25),
  [_Server Side Request Forgery Prevention Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
  (25),
  [_Session Management Cheat Sheet_](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
  (25).
- **Standards**:
  [_HTML Living Standard: Server-sent events_](https://html.spec.whatwg.org/multipage/server-sent-events.html)
  (17, 30),
  [_ISO 4217 List One_](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml)
  (13),
  [_NO_COLOR: disabling ANSI color output by default_](https://no-color.org/)
  (19),
  [_POSIX.1-2024, Utility Conventions_](https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap12.html)
  (19),
  [_Protocol Buffers: Language Guide (proto 3)_](https://protobuf.dev/programming-guides/proto3/)
  (16), [_Protocol Buffers: Overview_](https://protobuf.dev/overview/) (16),
  [_RFC 4180: Common Format and MIME Type for Comma-Separated Values (CSV) Files_](https://www.rfc-editor.org/rfc/rfc4180)
  (15),
  [_RFC 6455: The WebSocket Protocol_](https://www.rfc-editor.org/rfc/rfc6455)
  (17),
  [_RFC 6750: The OAuth 2.0 Authorization Framework: Bearer Token Usage_](https://www.rfc-editor.org/rfc/rfc6750)
  (25),
  [_RFC 6901: JavaScript Object Notation (JSON) Pointer_](https://www.rfc-editor.org/rfc/rfc6901)
  (16),
  [_RFC 7493: The I-JSON Message Format_](https://www.rfc-editor.org/rfc/rfc7493)
  (16),
  [_RFC 7519: JSON Web Token (JWT)_](https://www.rfc-editor.org/rfc/rfc7519)
  (25), [_RFC 7946: The GeoJSON Format_](https://www.rfc-editor.org/rfc/rfc7946)
  (16),
  [_RFC 8259: The JavaScript Object Notation (JSON) Data Interchange Format_](https://www.rfc-editor.org/rfc/rfc8259)
  (16),
  [_RFC 8725: JSON Web Token Best Current Practices_](https://www.rfc-editor.org/rfc/rfc8725)
  (25), [_RFC 9110: HTTP Semantics_](https://www.rfc-editor.org/rfc/rfc9110)
  (17, 25), [_RFC 9113: HTTP/2_](https://www.rfc-editor.org/rfc/rfc9113) (17),
  [_RFC 9954: Hybrid Key Exchange in TLS 1.3_](https://datatracker.ietf.org/doc/rfc9954/)
  (25),
  [_The Idempotency-Key HTTP Header Field_](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/)
  (23),
  [_.ZIP File Format Specification_](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)
  (15).
- **Other languages and systems**:
  [_Bash Reference Manual_](https://www.gnu.org/software/bash/manual/html_node/Exit-Status.html)
  (19), [_close(2)_](https://man7.org/linux/man-pages/man2/close.2.html) (4,
  15),
  [_EventSource_](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)
  (17), [_fsync(2)_](https://man7.org/linux/man-pages/man2/fsync.2.html) (15),
  [_Iteration protocols_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
  (6),
  [_Iterator_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator)
  (6),
  [_JavaScript execution model_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model)
  (8),
  [_Math.round()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/round)
  (13), [_Node.js: Child process_](https://nodejs.org/api/child_process.html)
  (19), [_Node.js: CommonJS modules_](https://nodejs.org/api/modules.html) (7),
  [_npm: folders_](https://docs.npmjs.com/cli/v12/configuring-npm/folders) (11),
  [_npm: npm-install_](https://docs.npmjs.com/cli/v12/commands/npm-install)
  (11),
  [_Number.MAX_SAFE_INTEGER_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER)
  (16),
  [_pip: Dependency Resolution_](https://pip.pypa.io/en/stable/topics/dependency-resolution/)
  (11),
  [_proc_pid_cmdline(5)_](https://man7.org/linux/man-pages/man5/proc_pid_cmdline.5.html)
  (19),
  [_Promise.all()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all)
  (10),
  [_Promise.any()_](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/any)
  (8),
  [_Python: Built-in Functions_](https://docs.python.org/3/builtins/functions.html)
  (13),
  [_Python: Coroutines and tasks_](https://docs.python.org/3/library/asyncio-task.html)
  (8, 10), [_Python: datetime_](https://docs.python.org/3/library/datetime.html)
  (1),
  [_Python: Developing with asyncio_](https://docs.python.org/3/library/asyncio-dev.html)
  (8),
  [_Python: Functional programming guide_](https://docs.python.org/3/howto/functional.html)
  (6), [_Python: Glossary_](https://docs.python.org/3/glossary.html) (6),
  [_rename(2)_](https://man7.org/linux/man-pages/man2/rename.2.html) (15),
  [_Set-Cookie_](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
  (25),
  [_TSConfig: useUnknownInCatchVariables_](https://www.typescriptlang.org/tsconfig/useUnknownInCatchVariables.html)
  (4).
- **Bots and hosting**:
  [_Customizing how changed files appear on GitHub_](https://docs.github.com/en/repositories/working-with-files/managing-files/customizing-how-changed-files-appear-on-github)
  (28),
  [_Dependabot options reference_](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
  (12),
  [_Renovate: Automated Dependency Updates for Go Modules_](https://docs.renovatebot.com/modules/manager/gomod/)
  (12),
  [_Renovate: Minimum Release Age_](https://docs.renovatebot.com/key-concepts/minimum-release-age/)
  (12).
- **Patterns**:
  [_Anemic Domain Model_](https://martinfowler.com/bliki/AnemicDomainModel.html)
  (24),
  [_Blue Green Deployment_](https://martinfowler.com/bliki/BlueGreenDeployment.html)
  (29),
  [_Bulkhead pattern_](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead)
  (23), [_Circuit Breaker_](https://martinfowler.com/bliki/CircuitBreaker.html)
  (23), [_DDD_Aggregate_](https://martinfowler.com/bliki/DDD_Aggregate.html)
  (24),
  [_Pattern: Transactional outbox_](https://microservices.io/patterns/data/transactional-outbox.html)
  (24),
  [_Stripe: Idempotent requests_](https://docs.stripe.com/api/idempotent_requests)
  (23), [_Test Coverage_](https://martinfowler.com/bliki/TestCoverage.html)
  (21).
