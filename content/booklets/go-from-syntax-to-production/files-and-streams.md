---
title: Files and streams
summary:
  How a 13 MB program does the work of a 660 MB one, by reading, copying,
  limiting, and saving data without ever holding all of it.
type: open
status: draft
tags: [go, io, files, streams]
last-verified: 2026-12-30
chapter: 15
terms:
  io.Reader: "#read-fills-your-buffer"
  io.Writer: "#read-fills-your-buffer"
  io.EOF: "#read-fills-your-buffer"
  io.Copy: "#plumbing"
  io.TeeReader: "#plumbing"
  io.MultiWriter: "#plumbing"
  io.Pipe: "#when-both-sides-want-to-drive"
  bufio.Scanner: "#the-notes-stop-at-1912"
  atomic write: "#replacing-a-file-that-somebody-is-reading"
  os.Root: "#a-file-name-from-a-phone"
  io/fs: "#a-directory-you-can-pass-around"
  embed: "#files-inside-the-program"
  CSV: "#a-spreadsheet-from-finance"
  gzip: "#an-archive-from-outside"
---

# Files and streams

## TL;DR

- Read a file whole when you know it is small. For anything that grows, handle
  one row at a time, and the size of the file stops mattering.
- `Read` may fill only part of the buffer, and it may return data together with
  an error. Use the first `n` bytes before you look at the error.
- Finish an output in the order the data flows: flush, close the compressor,
  close the file. Check each of those errors, because the last bytes travel
  then.
- To replace a file, write a temporary one next to it and rename. To open a name
  that came from outside, use `os.Root`.
- `io.LimitReader` and `bufio.Scanner` can both stop early and look finished.
  Call `Err` on the scanner, and use a limit that returns an error.

## Night 29

Nadia Rahman closes the books, and in December she wanted to check a bill. The
insurer charges us for every minute that a courier is on duty, except for
breaks. So a job went through the shift log each night. The log has a row for
every courier and every minute of the month so far. The job left out the breaks,
compressed what remained, and put the file where finance could find it.

That worked for 28 nights. On the 29th the job was killed, because it had used
more than the 512 MB it is allowed. Nobody had touched it in weeks.

Ines, the backend engineer who got the call, had also written the job, on an
afternoon with better things to do. Get everything, change it, put it back. Here
it is without the error checks, which were fine
([the whole function](./code/lessons/streams/export.go) has them):

```go
data, _ := os.ReadFile(src)
rows, _ := csv.NewReader(bytes.NewReader(data)).ReadAll()
insured := slices.DeleteFunc(rows, func(row []string) bool {
	return row[stateColumn] == "break"
})

var text, zipped bytes.Buffer
csv.NewWriter(&text).WriteAll(insured)
zw := gzip.NewWriter(&zipped)
zw.Write(text.Bytes())
zw.Close()
os.WriteFile(dst, zipped.Bytes(), 0o644)
```

You can try it. `makelog` prints an invented December for 60 couriers, 88 MB of
it, and `export` reports how much memory the Go runtime took from the operating
system:

```text
$ go run ./streams/makelog > /tmp/log.csv
$ go run ./streams/export -whole /tmp/log.csv /tmp/export.csv.gz
930000 insured minutes, 662 MB of memory
```

That is more than seven times the size of the log, and the operating system's
own count, 656 MB, agrees. We gave it logs of different lengths, to see how the
month had gone:

```chart
type: line
title: Memory the export needs, by night of the month
subtitle: The shift log grows by 2.8 MB a night. Median of three runs.
unit: " MB"
labels: ["5", "10", "15", "20", "25", "30"]
xLabel: Nights in the log
series:
  - name: Whole file
    values: [114, 208, 347, 399, 438, 649]
  - name: Row by row
    values: [12, 13, 13, 13, 13, 13]
  - name: Limit
    values: [512, 512, 512, 512, 512, 512]
source: "`code/lessons/streams/export`, on an Apple M4 Pro with Go 1.27.5."
```

_Figure: The memory of the first version climbs in steps, and the last one goes
past the limit._

The lower line is where this chapter is going. The upper one explains the
timing. Night 28 took 460 MB, and night 29 took 670. A `bytes.Buffer` that is
full moves to a new array of about twice the size, and for a moment it has both.
On night 29 the finished text went past 64 MiB, so it moved once more, into a
new array of 134 MB. That alone broke the limit, and the rest of the jump is the
timing of the garbage collector. If you watch the memory of a job like this one,
90 percent of the limit can look calm right up to the end.

### What takes up the room

[`parts`](./code/lessons/streams/parts/main.go) does the same work, and weighs
the pieces after each step:

```text
$ go run ./streams/parts /tmp/log.csv
the file:         88 MB
its rows:         282 MB
without breaks:   240 MB
the export:       73 MB of text
in a buffer of:   135 MB
```

The second line is the expensive one. A row here is about 80 bytes of text in
nine fields. As a `[]string` it also needs a string header of 16 bytes for each
field, which makes 144 bytes, and 24 more for the slice. The program spends
twice as much on knowing where things are as on the things.

The obvious fix is a larger limit. Ines set it to 1 GB, the export ran, and
everybody went home for New Year's. On 12 January Nadia asked for one file with
everything since 6 November, the day Dispatch went live. That is 67 nights and
190 MB of log, and at the same ratio about 1.4 GB of memory.

The clever fix is `GOMEMLIMIT`, which tells the garbage collector how much
memory it should aim for ([chapter 26](./inside-go.md)). We asked for 100 MiB.
The program still took more than 600 MB, and twice the time. The collector
worked hard and found little, because the program is still using most of it.

## One row at a time

Nothing in the export needs two rows at once. To decide whether a minute is
insured, you look at that minute. So read a row, decide, write it, and forget
it:

```go
// Export writes the insured minutes of the log src to dst, compressed, one row
// at a time.
func Export(dst io.Writer, src io.Reader) (int, error) {
	in := csv.NewReader(src)
	in.ReuseRecord = true
	zw := gzip.NewWriter(dst)
	out := csv.NewWriter(zw)

	head, err := in.Read()
	if err != nil {
		return 0, fmt.Errorf("read shift log header: %w", err)
	}
	if len(head) <= stateColumn {
		return 0, fmt.Errorf("shift log has %d columns: %w",
			len(head), csv.ErrFieldCount)
	}
	if err := out.Write(head); err != nil {
		return 0, fmt.Errorf("write export: %w", err)
	}

	insured := 0
	for {
		row, err := in.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return 0, fmt.Errorf("read shift log: %w", err)
		}
		if row[stateColumn] == "break" {
			continue
		}
		if err := out.Write(row); err != nil {
			return 0, fmt.Errorf("write export: %w", err)
		}
		insured++
	}

	out.Flush()
	if err := out.Error(); err != nil {
		return 0, fmt.Errorf("write export: %w", err)
	}
	if err := zw.Close(); err != nil {
		return 0, fmt.Errorf("finish export: %w", err)
	}
	return insured, nil
}
```

```text
$ go run ./streams/export /tmp/log.csv /tmp/export.csv.gz
930000 insured minutes, 13 MB of memory
```

It varies between 12 and 17, for five nights as for thirty-one. Both versions
take just under half a second here, and their output is the same to the last
byte once you unpack it. (Delete `/tmp/log.csv` and `/tmp/export.csv.gz` when
you've seen enough.)

```mermaid
flowchart LR
  accTitle: The streaming export
  accDescr: Rows flow from the log file through a CSV reader, a filter for breaks, a CSV writer, and a gzip writer into the export file.
  A[shift log] --> B[csv.Reader]
  B --> C{break?}
  C -- no --> D[csv.Writer]
  D --> E[gzip.Writer]
  E --> F[export file]
```

_Figure: Each stage holds one row or one small buffer, so the length of the log
appears nowhere._

The header gets a check of its own. Without it, an empty log would become a
valid export with nothing in it, and a log with two columns would panic at
`row[stateColumn]`.

Look at the signature again. `Export` doesn't take file names. It takes
something to read from and something to write to, and it neither knows nor cares
what they are. A test hands it a string, the nightly job a file, and later in
this chapter an HTTP request will be at the other end.

## The last bytes leave when you close

After its loop, `Export` flushes, checks, and closes, which looks like tidying
up. Here is what a file holds without it:

```go
var file bytes.Buffer
zw := gzip.NewWriter(&file)
fmt.Fprintln(zw, "212,Wim Dekker,riding")
fmt.Println(file.Len(), "bytes")
```

```text
10 bytes
```

Those ten bytes are the gzip header. Wim Dekker, one of our couriers, is still
inside `zw`, which is waiting for more text because it compresses better in
large pieces. Whoever opens this file gets no text and the error
`unexpected EOF`.

That's the good case. In the bad one you do close everything, in the wrong
order:

```go
zw := gzip.NewWriter(&file)
out := csv.NewWriter(zw)
out.Write([]string{"212", "Wim Dekker", "riding"})
zw.Close()
out.Flush()
fmt.Println(out.Error())
```

```text
flate: closed writer
```

The row was waiting one stage earlier, in the CSV writer. By the time it was
flushed, the compressor had already written its footer and shut the door. The
file is a perfectly valid gzip file. It unpacks without a complaint and has
nothing in it. `out.Error()` is the only one who knows, and it's easy to
overlook, because `Flush` on a `csv.Writer` returns nothing.

So finish in the direction in which the data flows. Flush the `csv.Writer`, then
close the `gzip.Writer`, and the export file comes last. Neither `csv.Writer`
nor `gzip.Writer` closes the thing below it, which is why each stage needs its
own line.

The file has a `Close` that can fail as well. The Linux manual warns that an
error from an earlier write may be reported only there. If you ignore it, you
can lose data without a sign. Network file systems and disk quotas are where
you're most likely to meet this.[^close] Therefore `defer f.Close()` is fine for
a file you read, and not enough for one you write. If you know Python, this is
the part that `with open(...)` did for you. [Chapter 4](./errors.md) shows how
to get the error out of a `defer`, and further down we'll need no trick at all.

## Read fills your buffer

All of this rests on two interfaces with one method each:

```go
type Reader interface {
	Read(p []byte) (n int, err error)
}

type Writer interface {
	Write(p []byte) (n int, err error)
}
```

Files and network connections are both at once. The body of an HTTP request is a
reader, a hash is a writer, and a compressor is a writer that has another writer
below it. Because the interfaces are this small, almost anything can sit on top
of anything else.

Kofi, who builds Dispatch with Ines, asked why `Read` wants a slice from him and
doesn't return one. If it did, every call would have to allocate, or lend him a
buffer that it needs back. This way the caller brings one buffer and uses it a
million times.

The price is a contract with some fine print, and most people learn it from a
bug. Here is a copy loop as it often looks on the first try, with a tiny buffer
so that you can watch:

```go
buf := make([]byte, 8)
for {
	_, err := src.Read(buf)
	if err == io.EOF {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := dst.Write(buf); err != nil {
		return err
	}
}
```

It gets `Wim,centre,riding` and writes this:

```text
Wim,centre,ridinge,ridin
```

```text The eight places of the buffer after each of the three reads
                ┌───┬───┬───┬───┬───┬───┬───┬───┐
 read 1, n = 8  │ W │ i │ m │ , │ c │ e │ n │ t │
                ├───┼───┼───┼───┼───┼───┼───┼───┤
 read 2, n = 8  │ r │ e │ , │ r │ i │ d │ i │ n │
                ├───┼───┼───┼───┼───┼───┼───┼───┤
 read 3, n = 1  │ g │ e │ , │ r │ i │ d │ i │ n │
                └───┴───┴───┴───┴───┴───┴───┴───┘
                  ↑   the other seven are left over from read 2
```

_Figure: Only the first `n` bytes are new, and a full buffer is never promised._

The `n` that this loop throws away is the point of the call. `Read` returns what
it has, and that may be one byte. A network connection does so all the time,
because it won't make you wait for the rest. Zero bytes without an error means
that nothing happened, and you ask again. If you need an exact number of bytes,
say so with `io.ReadFull`.

Change the last call to `dst.Write(buf[:n])`, and it works, with files and in
every ordinary test. Then we ran it on a reader from `testing/iotest`, a package
that exists to be unpleasant:

```go
log := strings.NewReader("Wim,centre,riding")
copyBetter(&out, iotest.DataErrReader(log))
```

```text
Wim,centre,ridin
```

The `g` is gone. A reader is allowed to deliver its last bytes and the end of
the file in the same call.[^reader] `io.EOF` is an ordinary error value that
means "there is no more", and the loop saw it and left, with one byte still in
its hands. (`Read` must return `io.EOF` itself, never wrapped, so `==` is fine
here.) So handle the `n` bytes first, and the error after that:

```go
n, err := src.Read(buf)
if n > 0 {
	if _, err := dst.Write(buf[:n]); err != nil {
		return err
	}
}
if err == io.EOF {
	return nil
}
if err != nil {
	return err
}
```

`Write` is stricter. If it takes fewer bytes than you gave it, it has to return
an error, so one check is enough. And neither side may keep `p` after it
returns, because the caller is about to fill it with something else.[^reader] If
you write a `Writer` that collects slices for later, copy them, or they will all
show the last row.

Now forget the loop, because you'll almost never write it. You'll call
`io.Copy`. But you will write a `Read` method one day, and somebody else's loop
will trust it. `iotest.TestReader` checks one against the contract, and it's a
single line in a test.

## Plumbing

`io.Copy(dst, src)` moves everything from a reader to a writer, through one
buffer of 32 KB.[^copysrc] It returns the number of bytes and the first error,
and the normal end isn't an error. It also looks for a shortcut. If one of the
two knows how to do the job itself, `io.Copy` lets it.[^iodoc] On Linux an
`*os.File` can ask the kernel to copy between two files, or from a file to a
socket, without the bytes passing through your program.[^zerocopy] That's worth
knowing before you wrap a file in a reader of your own and hide it from view.

Finance wants a checksum next to each export. You could write the file and then
read it again, or you could split the stream. A hash is a writer, so it can
stand next to the file and see the same bytes go by:

```go
sum := sha256.New()

n, err := io.Copy(io.MultiWriter(&file, sum), src)
if err != nil {
	fmt.Println(err)
	return
}
fmt.Printf("%d bytes, sha256 %x...\n", n, sum.Sum(nil)[:6])
```

```text
22 bytes, sha256 ffa1cba12e98...
```

The checksums were right, and the first file that Nadia checked was reported as
damaged. The program that checks has a CSV reader in the middle, which wants to
read, so it uses `io.TeeReader`. That one shows everything that is read from it
to a writer:

```go
in := csv.NewReader(io.TeeReader(src, sum))
```

It looked at the first ten rows, found nothing wrong with them, and compared the
checksum. We counted what the hash had been shown by then:

```text
ten rows: 756 bytes
the hash: 4096 bytes
```

So it was the checksum of neither the file nor the ten rows. The CSV reader
fetches 4 KB at a time, and the tee sees what is fetched. Read to the end before
you ask a hash for its opinion. `io.Copy(io.Discard, r)` does that, if `r` is
the tee and you don't need the rest.

If the pieces come one after the other, `io.MultiReader` joins them. Marit, of
courier operations, has scripts that write CSV files without column names, and
she sees no reason to change that. We put the names in front:

```go
head := strings.NewReader("courier,name\n")
all, _ := csv.NewReader(io.MultiReader(head, body)).ReadAll()
```

### A limit that says nothing

Couriers upload a scan of their work papers, and a phone can send as much as it
likes. `io.LimitReader(r, n)` stops after `n` bytes, and it's the first thing
everyone finds. Watch what it says when there is more:

```go
upload := strings.NewReader("Wim Dekker's papers are valid until 2027")
data, err := io.ReadAll(io.LimitReader(upload, 36))
fmt.Printf("%q %v\n", data, err)
```

```text
"Wim Dekker's papers are valid until " <nil>
```

It protects your memory and then lies about the data. To the reader behind it, a
limit and the end of the file are the same thing. That is the right tool when
you know that a part of a stream is `n` bytes long, and the wrong one for
rejecting what is too large.

So here is a reader of our own. It asks for one byte more than it allows, to
find out whether there is one:

```go
// AtMost returns a reader that passes on up to n bytes of r. If r has more, it
// fails with ErrTooLarge, where io.LimitReader would report a normal end.
func AtMost(r io.Reader, n int64) io.Reader { return &atMost{r: r, left: n} }

type atMost struct {
	r    io.Reader
	left int64
}

func (a *atMost) Read(p []byte) (int, error) {
	if a.left < 0 {
		return 0, ErrTooLarge
	}
	if int64(len(p))-1 > a.left {
		p = p[:a.left+1] // one more than allowed, to see if there is more
	}
	n, err := a.r.Read(p)
	a.left -= int64(n)
	if a.left < 0 {
		return n - 1, ErrTooLarge
	}
	return n, err
}
```

Most readers you'll write look like this one. They hold another reader, call it,
and adjust what comes back. In an HTTP handler you don't need it, because
`http.MaxBytesReader` also returns an error, and has the server close the
connection if it can.[^maxbytes] [Chapter 17](./http-servers-and-clients.md)
uses it.

### When both sides want to drive

Then finance moved the exports to a storage service, which takes them over HTTP.
`Export` wants a writer, so that it can push rows into it. An HTTP request wants
a reader, so that it can pull the body out. Each expects the other to hold
still.

You can write the export into a buffer and send that, and be back at night 29.
`io.Pipe` gives you two ends instead. What goes into the writer comes out of the
reader. Nothing is stored between them, so a write waits until somebody has read
it. Two parties that wait for each other need two goroutines:

```go
// ExportReader returns the export of the log src as a stream. The caller must
// close it, also when it stops reading early.
func ExportReader(src io.Reader) io.ReadCloser {
	pr, pw := io.Pipe()
	go func() {
		_, err := Export(pw, src)
		pw.CloseWithError(err) // when err is nil, the reader gets io.EOF
	}()
	return pr
}
```

```go
body := ExportReader(log)
defer body.Close()
req, err := http.NewRequestWithContext(ctx, http.MethodPut, url, body)
```

It's tempting to write `pw.Close()` there. That tells the reader that the export
is complete. If the log was damaged in row 40,000, the storage service would get
the rows before it and a clean end, and answer 200. With `CloseWithError` the
damage arrives at the other end as an error, the request fails, and you hear
about it.

The comment about closing is there because of the goroutine. If the reader walks
away, the export waits in `Write` forever, which is the leak from
[chapter 8](./goroutines-channels-select.md). Closing the read end makes that
write fail, and the goroutine goes home. The HTTP client closes the body for
you, even when the request fails.[^clientdo] But if the URL is bad,
`NewRequestWithContext` returns an error, no client ever sees the body, and the
goroutine waits. That is what the `defer` is for. Closing twice does no harm.

## The notes stop at 19:12

Tomasz, who runs the evening, types notes while he works: who is late, who swaps
with whom. Dispatch counts them for the report of the night. One evening it
found two notes, and he was sure that he had written more.

```go
notes := 0
in := bufio.NewScanner(log)
for in.Scan() {
	notes++
}
fmt.Println(notes, "notes")
```

His third note said "broken wheel", and he had pasted the photo into it. As
text. That made a line of 88,000 characters. A `bufio.Scanner` gives you a file
line by line, in a loop that looks as if nothing could go wrong. But it refuses
a line that doesn't fit into 64 KB, and stops for good.[^scanner] `Scan` returns
`false`, exactly as it does at the end of the file. The difference is in a
method that the loop never called:

```go
fmt.Println(in.Err())
```

```text
bufio.Scanner: token too long
```

Always ask `Err` after the loop. A disk that fails in the middle of the file
looks the same as a photo of a wheel. If long lines are to be expected, raise
the limit before you start:

```go
in := bufio.NewScanner(log)
in.Buffer(nil, 1<<20) // lines of almost 1 MB
```

And if you can't name a limit, use `bufio.NewReader` and its `ReadString('\n')`,
which takes any length. It returns a last line without a line break together
with `io.EOF`, so the missing `g` can happen to you here too. Any length
includes the 4 GB line that somebody sends you on purpose, so put `AtMost` in
front of it when the text comes from outside.

> [!NOTE]
> Go 1.28: `go vet` is expected to report a scanner loop without this
> check.[^go128] The release candidate already reports
> [our loop](./code/lessons/streams/broken/notes.go), and Go 1.27 says nothing.

### Small writes are expensive

`bufio` helps in the other direction as well. An `*os.File` has no buffer of its
own, so each `Fprintln` to it is a call to the operating system. We counted,
with a writer that does nothing else:

```go
// meter counts what passes through it.
type meter struct{ writes, bytes int }

func (m *meter) Write(p []byte) (int, error) {
	m.writes++
	m.bytes += len(p)
	return len(p), nil
}
```

```go
for id := range 10_000 {
	fmt.Fprintln(&direct, id)
}

out := bufio.NewWriter(&buffered)
for id := range 10_000 {
	fmt.Fprintln(out, id)
}
fmt.Println(direct)
fmt.Println(buffered)
out.Flush()
fmt.Println(buffered)
```

```text
{10000 48890}
{11 45056}
{12 48890}
```

Twelve writes instead of ten thousand. The second line is the one to remember,
since it shows what the file holds when you forget `Flush`: everything up to a
round 45,056 bytes, and a last line that breaks off in the middle. A file whose
size is a multiple of 4,096 is a small confession.

`csv.Writer` has a buffer already. `gzip.Writer` has one for what goes in, and
hands on what comes out in small pieces. The export of December made 32,677
writes that way, of 245 bytes on average. With a `bufio.Writer` between the
compressor and the file there are 1,963, and `ExportFile` has one. It is one
more stage to flush, after the compressor is closed.

## Replacing a file that somebody is reading

Until Dispatch has replaced all of the old programs, the Node process that shows
customers their food still has to know who's on duty. Dispatch writes
`on-duty.json` for it, every ten seconds. And once or twice an evening, the Node
process logged this, and every customer looked at a map without couriers:

```text
Unexpected end of JSON input
```

The code was one call to `os.WriteFile`, which looks like one step. It is
several. It empties the file, and then writes the new content into it, and in
between the file exists and has nothing in it. Somebody who reads every few
seconds will hit that gap sooner or later. If the program is killed at that
moment, the gap stays. The documentation says as much: a failure in the middle
can leave the file partly written.[^osdoc]

The cure is old and works for every kind of file. Write a new file under another
name, and when it's complete, give it the name of the old one. Renaming is
_atomic_ on Unix. Whoever opens the name gets the old file or the new one, and
nothing else.[^rename]

```go
// Save replaces the file name with what write produces. When anything fails,
// the old file stays as it was.
func Save(name string, write func(io.Writer) error) error {
	tmp, err := os.CreateTemp(filepath.Dir(name), "."+filepath.Base(name)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // finds nothing once the file is renamed
	defer tmp.Close()           // for the early return

	if err := write(tmp); err != nil {
		return err
	}
	if err := errors.Join(tmp.Chmod(0o644), tmp.Sync(), tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), name)
}
```

The temporary file lives in the same directory as the final one.
`os.CreateTemp("", …)` would put it into the system's directory for temporary
files. That may be on another file system, and Linux can't rename across two of
them.[^rename] It would work on your laptop and fail on the server.

`Chmod` is there because `CreateTemp` makes files that only their owner can
read.[^osdoc] The Node process runs as somebody else. Without this line the
first version of the fix would have been worse than the bug. It is a fixed mode,
though. `os.WriteFile` keeps the permissions of a file that exists,[^osdoc] and
`Save` doesn't: a file that was private is readable by everybody afterwards.
Don't use it for secrets.

`Sync` asks the operating system to put the bytes on the disk before the name
points at them. Skip it, and a power cut may leave you the new name with nothing
behind it, since closing a file doesn't put it on the disk.[^close] For a list
that is ten seconds old by definition, you may decide that you don't care. For
Nadia's export we do. Purists also sync the directory, since the rename itself
may still be in memory.[^fsync] Without that, a power cut can undo a `Save` that
has already returned nil. Then you have the old file, or none if there wasn't
one. We can live with that, because the job can run again. Just don't delete the
source because `Save` returned nil.

And here the error from `Close` needs no trick. `Save` closes the file itself,
as a step like any other, and the deferred `Close` only matters when we leave
early. Calling it a second time returns an error that nobody wants. If the
program is killed halfway, the temporary file stays behind. Nobody reads it, but
have something sweep the directory now and then.

One warning for people who like symbolic links. If `name` is a link, the rename
replaces the link and leaves its target alone.[^rename] On Windows, Go doesn't
promise that a rename is atomic.[^osdoc]

`ExportFile` puts the two halves together, and a half-finished export can't be
downloaded anymore:

```go
var insured int
err = Save(dst, func(w io.Writer) error {
	out := bufio.NewWriter(w)
	var err error
	if insured, err = Export(out, in); err != nil {
		return err
	}
	return out.Flush()
})
```

### Which call opens what

| You want to                           | Use                                               |
| ------------------------------------- | ------------------------------------------------- |
| Read a small file you own             | `os.ReadFile`                                     |
| Read anything else                    | `os.Open`                                         |
| Start a file from nothing             | `os.Create`, which empties an existing one        |
| Add to the end                        | `os.OpenFile` with `O_APPEND\|O_CREATE\|O_WRONLY` |
| Create it, and fail if it exists      | `os.OpenFile` with `O_CREATE\|O_EXCL\|O_WRONLY`   |
| Replace it while others read          | `Save`, as above                                  |
| Have a scratch file, or a scratch dir | `os.CreateTemp`, `os.MkdirTemp`, then remove it   |

In a test, `t.TempDir()` gives you a directory and cleans it up. And to find out
whether a file exists, open it, and look at the error with
`errors.Is(err, fs.ErrNotExist)`. If you check first and open later, the answer
may be out of date by then.

## A file name from a phone

Back to those work papers. The app sends a photo and its file name, and our
first version saved it under that name in `/srv/papers`. In the review Kofi
asked what happens if the name is `../papers-old/212.pdf`. So a check went in:

```go
name := "../papers-old/212.pdf" // from the phone
full := filepath.Join("/srv/papers", name)
fmt.Println(full, strings.HasPrefix(full, "/srv/papers"))
```

```text
/srv/papers-old/212.pdf true
```

Another directory, and the check is happy, because `/srv/papers-old` does start
with `/srv/papers`. You can repair that with a slash, or with `filepath.IsLocal`
(Go 1.20), which refuses names that lead outside. Then somebody finds out about
symbolic links, which are not visible in the name at all, and you can repair
that too. The Go blog walks through the repairs. The last one still loses to
somebody who swaps a directory for a link between your check and your
`Open`.[^osroot]

For `scans/212.pdf`, the check sees that `scans` is an ordinary directory. A
moment later `scans` is a link to `/etc`, and `Open` follows it.

`os.Root` (Go 1.24) turns it around. You open the directory once, and then ask
_it_ for files. It refuses every name that leads outside, with dots or through a
link:

```go
papers, err := os.OpenRoot(filepath.Join(dir, "papers"))
if err != nil {
	fmt.Println(err)
	return
}
defer papers.Close()

fmt.Println(papers.WriteFile("212.pdf", []byte("valid"), 0o644))
fmt.Println(papers.WriteFile("../secrets.env", []byte("mine now"), 0o644))
_, err = papers.ReadFile("latest.pdf") // a link to ../secrets.env
fmt.Println(err)
```

```text
<nil>
openat ../secrets.env: path escapes from parent
openat latest.pdf: path escapes from parent
```

For comparison, `os.ReadFile` on that same link returns `"TOKEN=hunter2\n"`.

A `Root` has most of what the `os` package has. The first release had only the
basics, and `ReadFile`, `WriteFile`, `MkdirAll`, `Rename`, and others came with
Go 1.25. For a single file there is `os.OpenInRoot(dir, name)`. The blog's rule
of thumb is a good one: where you join a fixed directory and a name from
outside, you probably want a root.[^osroot] It guards the border and nothing
else. A name that already exists inside is overwritten, so a second `212.pdf`
replaces Wim's. Mounted directories and device files inside the root can still
be reached. And a link with an absolute path is refused, even when it leads back
in.[^osdoc]

So don't use their name if you can help it. We store Wim's papers as `212.pdf`,
since we know who he is, and keep `IMG_2041 (3).pdf` in the database, where it
can't hurt anybody. A root is for the cases where the name has to come from
outside, and an archive is the classic one. We'll get to that.
[Chapter 25](./security.md) has the rest of what strangers send you.

## A directory you can pass around

The disk with the exports is almost full, and Ines wants to know which month did
it. The function that adds up the sizes takes neither a path nor a root:

```go
// Sizes adds up the exports in each directory of fsys.
func Sizes(fsys fs.FS) (map[string]int64, error) {
	sizes := map[string]int64{}
	add := func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || path.Ext(name) != ".gz" {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		sizes[path.Dir(name)] += info.Size()
		return nil
	}
	return sizes, fs.WalkDir(fsys, ".", add)
}
```

`fs.FS`, from the package `io/fs`, does for a directory what `io.Reader` does
for a file. It is an interface with one method, `Open`, and anything that has it
is a tree of files to read. So a test needs no disk. It uses a map:

```go
exports := fstest.MapFS{
	"2026-11/shifts.csv.gz": {Data: make([]byte, 300)},
	"2026-12/shifts.csv.gz": {Data: make([]byte, 500)},
	"2026-12/tips.csv.gz":   {Data: make([]byte, 40)},
	"2026-12/notes.txt":     {Data: []byte("ask Nadia")},
}
fmt.Println(Sizes(exports))
```

```text
map[2026-11:300 2026-12:540] <nil>
```

For the real directory, open a root and pass `root.FS()`. There is an older way,
`os.DirFS("exports")`, but it follows symbolic links to wherever they
lead.[^osdoc]

`WalkDir` calls your function for every file and directory, in alphabetical
order. The `err` it hands you says that something couldn't be read, and you
decide whether that ends the walk. Return it, and it does. Return `fs.SkipDir`,
and only this directory is left out. What you can't do is ignore it. If the
start of the walk doesn't exist, `d` is nil, and `d.IsDir()` panics.[^fsdoc]

The names use forward slashes on every system, and they don't begin with one, or
with a `./`. Get it wrong, and the error blames the file:

```go
for _, name := range []string{
	"2026-12/tips.csv.gz", "/2026-12/tips.csv.gz", "./2026-12/tips.csv.gz",
} {
	_, err := fs.Stat(exports, name)
	fmt.Println(fs.ValidPath(name), err)
}
```

```text
true <nil>
false open /2026-12/tips.csv.gz: file does not exist
false open ./2026-12/tips.csv.gz: file does not exist
```

So `Sizes` uses the package `path`, because `path/filepath` would use
backslashes on Windows. An `fs.FS` can only be read. For a function that writes,
take an `*os.Root`.

### Files inside the program

Each zone of the city has some settings of its own, and they ship with the code.
The compiler can put files into the program, so the server gets one file and
can't lose the others:

```go
// Zones holds the settings of each zone, compiled into the program.
//
//go:embed zones
var Zones embed.FS
```

The comment is an instruction, so there's no space after its slashes, and the
path starts from the directory of the package. You can't reach upwards with
`..`. For one file, a `string` or `[]byte` variable will do, and then you have
to import the package as `_ "embed"`.

An `embed.FS` is an `fs.FS`, so `Sizes` would accept it. There were three files
in our directory, and the program had two:

```go
names, _ := fs.Glob(Zones, "zones/*")
fmt.Println(names)
_, err := fs.ReadFile(Zones, "zones/_defaults.csv")
fmt.Println(err)
```

```text
[zones/centre.csv zones/north.csv]
open zones/_defaults.csv: file does not exist
```

When you name a directory, files that start with `_` or `.` are left out, and
the build doesn't mention it. Write `//go:embed all:zones` to get
everything.[^embed] Everything will include the `.DS_Store` of whoever builds on
a Mac, so we renamed the file.

## A spreadsheet from finance

CSV looks like a format you can parse with `strings.Split`. Then a courier
called "Haas, Hana" joins. Use `encoding/csv`, which knows about quotes, and
about line breaks inside them. It also counts:

```go
file := "courier,name,tip\n" +
	"212,Wim Dekker,500\n" +
	"213,\"Haas, Hana\",350\n" +
	"214,Bakker, Bas,200\n"
```

```text
["courier" "name" "tip"]
["212" "Wim Dekker" "500"]
["213" "Haas, Hana" "350"]
record on line 4: wrong number of fields
```

Every row must have as many fields as the first one, unless you set
`FieldsPerRecord`. Leave that alone. The person who forgot the quotes around Bas
would like to hear about it, and would like the line number.

The RFC that describes CSV says that there's no formal specification, and that
readers differ.[^rfc] Two of the differences reached us through Nadia's
spreadsheet. It separates fields with semicolons, which is a matter of
`in.Comma = ';'`. The other one you can't see. The column `courier` was missing,
although it was plainly the first word of the file:

```go
head, _ := in.Read()
fmt.Println(head[0] == "courier")
fmt.Printf("%q\n", head[0])
```

```text
false
"\ufeffcourier"
```

That's a byte order mark, an invisible character that some programs put at the
start of a UTF-8 file. Go's reader treats it as text. Cut it off with
`strings.TrimPrefix(head[0], "\ufeff")`. And print strings with `%q` when two of
them look equal and aren't.

`ReuseRecord`, which `Export` sets, makes `Read` use the same slice for each
row. That saves an allocation per row, and it's safe as long as you let go of
the row before the next one. Collect them, and you get the last one three times:

```text
[[214 Bas] [214 Bas] [214 Bas]]
```

Files travel in the other direction as well. A spreadsheet runs a cell that
starts with `=` as a formula, so a customer who writes `=HYPERLINK(…)` into the
note of an order can put a link into Nadia's sheet. OWASP calls this CSV
injection, lists more characters that need care, and admits that no cure suits
every program.[^owasp] We treat columns that people typed, and exercise 5 has
you write it.

## An archive from outside

The insurer sends corrections as a `.tar.gz`. That's a chain again: a file, a
decompressor, and a reader that finds the files in the stream. All three believe
what the sender says about names and sizes, and we shouldn't.

Compression is the first problem. We compressed 10 MB of zeros and got 20 KB. At
that ratio, an upload of 10 MB unpacks to about 5 GB, so a limit on the upload
does little for your disk. The limit belongs behind the decompressor, where
`AtMost` can count what comes out. The second problem is the name,
`../../etc/cron.d/hello` for instance, and there we have a root:

```go
// Unpack writes the regular files of a .tar.gz archive below root. It refuses
// archives that hold more than limit bytes once they are uncompressed.
func Unpack(root *os.Root, src io.Reader, limit int64) error {
	zr, err := gzip.NewReader(src)
	if err != nil {
		return fmt.Errorf("unpack: %w", err)
	}
	data := AtMost(zr, limit)
	tr := tar.NewReader(data)
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("unpack: %w", err)
		}
		if h.Typeflag != tar.TypeReg {
			continue // directories are made on demand, links are not wanted
		}
		// A sparse file is larger than its place in the archive, because the
		// holes never pass through gzip. The size in the header is the real one.
		if h.Size > limit {
			return fmt.Errorf("unpack %s: %w", h.Name, ErrTooLarge)
		}
		limit -= h.Size
		if err := unpackFile(root, h.Name, tr); err != nil {
			return fmt.Errorf("unpack: %w", err)
		}
	}
	// Reading to the end makes gzip compare its checksum.
	if _, err := io.Copy(io.Discard, data); err != nil {
		return fmt.Errorf("unpack: %w", err)
	}
	return nil
}

func unpackFile(root *os.Root, name string, src io.Reader) error {
	if err := root.MkdirAll(path.Dir(name), 0o755); err != nil {
		return err
	}
	f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, src)
	return errors.Join(err, f.Close())
}
```

The check of `h.Size` came later, because counting what leaves gzip wasn't
enough. A tar archive can hold a _sparse file_, which has holes, and the archive
only notes where they are. The tar reader fills them with zeros.[^tar] Those
zeros never pass through gzip, so `AtMost` doesn't count them. An archive of a
few hundred bytes got past our first version and left a file of 200 MB. `h.Size`
is the full size, with the holes. `AtMost` stays, because headers and skipped
entries cost work too.

`tr` is one reader for the whole archive. After each `Next` it reads as if it
were the current file, and it reports the end when that file is over.

The copy to `io.Discard` looks like waste. Gzip keeps a checksum at the very
end, and the reader compares it only when it gets there. Until then its
documentation asks you to treat the data as tentative.[^gzip] The tar reader
stops at the end of the archive, which comes a little earlier. Without that
line, an archive that was damaged on the way would unpack, and return nil.

And because we find that out last, the files are already there when the error
arrives. Unpack into a fresh directory, and rename it when `Unpack` returns nil.
Unlike a file, a directory can't replace an old one with `os.Rename`, so give
each its own name.

### Tar flows, zip doesn't

`archive/zip` looks similar, until you try to give it an upload. `zip.NewReader`
wants an `io.ReaderAt` and a size, which means that it wants to jump around:

```text A tar archive in reading order, and a zip archive with its directory last
          ┌──────────┬────────┬──────────┬────────┬─────┐
 .tar     │ header 1 │ data 1 │ header 2 │ data 2 │ end │   read from the left
          └──────────┴────────┴──────────┴────────┴─────┘
          ┌──────────┬────────┬──────────┬────────┬───────────┐
 .zip     │ header 1 │ data 1 │ header 2 │ data 2 │ directory │   start here
          └──────────┴────────┴──────────┴────────┴───────────┘
```

_Figure: The list of files in a zip archive comes at its end, so you need all of
it before you can open the first file._

The zip format keeps its central directory behind the files.[^zip] So save an
upload to a temporary file first, and open that. An `*os.File` is an
`io.ReaderAt`. Then the rules are the same as before: a root for the names, and
a limit on what comes out. Count that across all files of the archive together.

Writing either one is easier. `tar.Writer` and `zip.Writer` have an `AddFS` (Go
1.22) that takes a whole `fs.FS`. Close the archive, and then the compressor,
and then the file.

## Cheat sheet

| Situation                               | Do this                                            |
| --------------------------------------- | -------------------------------------------------- |
| A file that grows                       | Take an `io.Reader`, handle one item, forget it    |
| Move bytes from here to there           | `io.Copy(dst, src)`                                |
| Need exactly `n` bytes                  | `io.ReadFull(r, buf)`                              |
| Write to two places                     | `io.MultiWriter(a, b)`                             |
| Watch what somebody reads               | `io.TeeReader(r, w)`                               |
| Reject input that is too large          | `AtMost`, or `http.MaxBytesReader`                 |
| A writer here, a reader there           | `io.Pipe`, a goroutine, `CloseWithError`           |
| Read lines                              | `bufio.Scanner`, then `Err()`                      |
| Many small writes to a file             | `bufio.NewWriter`, then `Flush()`                  |
| Finish an export                        | Flush, close the compressor, close the file        |
| Replace a file                          | Temporary file beside it, `Sync`, `Close`, rename  |
| Open a name from outside                | `os.OpenRoot(dir)`, then its methods               |
| Walk a tree, and test it without a disk | `fs.WalkDir` over an `fs.FS`, `fstest.MapFS`       |
| Ship files in the program               | `//go:embed dir`, or `all:dir` for `_` and `.` too |
| Test a reader you wrote                 | `iotest.TestReader`                                |

## Self-check

1. The streaming export needs 13 MB for any number of nights. What could a log
   contain that would make it need much more?
2. Why does `Save` create its temporary file next to the target? Name what goes
   wrong in the system's directory for temporary files.
3. A colleague checks a file name with `filepath.IsLocal` and then calls
   `os.Open` on the joined path. Which attack does that stop, and which one does
   it miss?
4. A job reports 48,000 rows and no error. The file has 52,000. Name three
   places in this chapter where the others could have gone.
5. You can unpack a `.tar.gz` while it is still arriving, and a `.zip` you
   can't. Why, and what does unpacking early cost you?

## Exercises

Solutions are in [appendix A](./solutions.md).

1. **Easy.** Write `Head(dst io.Writer, src io.Reader, n int) error`, which
   prints the first `n` lines of a compressed export. Then show that it doesn't
   read the whole file, with `io.TeeReader` and the `meter` from this chapter.
2. **Easy.** Write a `progress` writer that prints a dot for every megabyte. Use
   it to watch an export, without changing `Export`.
3. **Medium.** This function has worked for a year. Find three ways in which it
   can lose notes and return nil, or lose the ones from yesterday. Then repair
   it.

   ```go
   func saveNotes(name string, notes []string) error {
   	f, err := os.Create(name)
   	if err != nil {
   		return err
   	}
   	defer f.Close()
   	out := bufio.NewWriter(f)
   	defer out.Flush()
   	for _, note := range notes {
   		fmt.Fprintln(out, note)
   	}
   	return nil
   }
   ```

4. **Medium.** This reader should turn a stream into upper case. It passes a
   test with five letters. Explain what happens with a larger input, repair it,
   and prove the repair with `iotest.TestReader`. ASCII letters are enough.

   ```go
   type upper struct{ r io.Reader }

   func (u upper) Read(p []byte) (int, error) {
   	data, err := io.ReadAll(u.r)
   	if err != nil {
   		return 0, err
   	}
   	if len(data) == 0 {
   		return 0, io.EOF
   	}
   	return copy(p, bytes.ToUpper(data)), nil
   }
   ```

5. **Medium.** Write `Sheet(w io.Writer, rows [][]string) error` for Nadia's
   spreadsheet: semicolons, a byte order mark, and no cell that would be run as
   a formula. Don't change the rows you were given.
6. **Medium.** Write `Newest(fsys fs.FS) (string, error)`, which returns the
   name of the `.gz` file that changed last. Decide what to do when there is
   none, and when a file disappears during the walk. Test it with a `MapFS`.
7. **Medium.** Prove that closing the result of `ExportReader` early ends its
   goroutine. Your test has to fail when you take the `Close` out.
   [Chapter 8](./goroutines-channels-select.md) names the tool for it, and
   [chapter 22](./fuzzing-benchmarks-synctest.md) explains it.
8. **Hard.** Nadia wants the log sorted by courier, and by time for each
   courier. Sorting needs all rows, and all rows need 282 MB. Do it with less
   than 50 MB and temporary files.

## Sources

[^close]:
    Linux man-pages project,
    [_close(2)_](https://man7.org/linux/man-pages/man2/close.2.html), section
    "Dealing with error returns from close()", version 6.20, 2026.

[^reader]:
    The Go Authors, [_Package io_](https://pkg.go.dev/io@go1.27.5#Reader), types
    `Reader` and `Writer`, Go 1.27 documentation, 2026.

[^copysrc]:
    The Go Authors,
    [_src/io/io.go_](https://github.com/golang/go/blob/go1.27.5/src/io/io.go),
    function `copyBuffer`, Go 1.27.5, 2026.

[^iodoc]:
    The Go Authors, [_Package io_](https://pkg.go.dev/io@go1.27.5#Copy),
    function `Copy`, Go 1.27 documentation, 2026.

[^zerocopy]:
    The Go Authors,
    [_src/os/zero_copy_linux.go_](https://github.com/golang/go/blob/go1.27.5/src/os/zero_copy_linux.go),
    Go 1.27.5, 2026.

[^clientdo]:
    The Go Authors,
    [_Package net/http_](https://pkg.go.dev/net/http@go1.27.5#Client.Do), method
    `Client.Do`, Go 1.27 documentation, 2026.

[^maxbytes]:
    The Go Authors,
    [_Package net/http_](https://pkg.go.dev/net/http@go1.27.5#MaxBytesReader),
    function `MaxBytesReader`, Go 1.27 documentation, 2026.

[^scanner]:
    The Go Authors,
    [_Package bufio_](https://pkg.go.dev/bufio@go1.27.5#Scanner), type `Scanner`
    and constant `MaxScanTokenSize`, Go 1.27 documentation, 2026.

[^go128]:
    The Go Authors,
    [_Go 1.28 Release Notes (draft)_](https://tip.golang.org/doc/go1.28),
    section "go vet", read on 30 December 2026.

[^osdoc]:
    The Go Authors, [_Package os_](https://pkg.go.dev/os@go1.27.5), `WriteFile`,
    `CreateTemp`, `Rename`, `DirFS`, and `Root`, Go 1.27 documentation, 2026.

[^rename]:
    Linux man-pages project,
    [_rename(2)_](https://man7.org/linux/man-pages/man2/rename.2.html), version
    6.20, 2026.

[^fsync]:
    Linux man-pages project,
    [_fsync(2)_](https://man7.org/linux/man-pages/man2/fsync.2.html), version
    6.20, 2026.

[^osroot]:
    Damien Neil, [_Traversal-resistant file APIs_](https://go.dev/blog/osroot),
    The Go Blog, 2025.

[^fsdoc]:
    The Go Authors,
    [_Package io/fs_](https://pkg.go.dev/io/fs@go1.27.5#WalkDirFunc), type
    `WalkDirFunc`, Go 1.27 documentation, 2026.

[^embed]:
    The Go Authors, [_Package embed_](https://pkg.go.dev/embed@go1.27.5), Go
    1.27 documentation, 2026.

[^rfc]:
    Yakov Shafranovich,
    [_RFC 4180: Common Format and MIME Type for Comma-Separated Values (CSV) Files_](https://www.rfc-editor.org/rfc/rfc4180), 2005.

[^owasp]:
    Timo Goosen and Albinowax,
    [_CSV Injection_](https://owasp.org/www-community/attacks/CSV_Injection),
    OWASP Foundation, read on 30 December 2026.

[^gzip]:
    The Go Authors,
    [_Package compress/gzip_](https://pkg.go.dev/compress/gzip@go1.27.5#Reader),
    type `Reader`, Go 1.27 documentation, 2026.

[^tar]:
    The Go Authors,
    [_Package archive/tar_](https://pkg.go.dev/archive/tar@go1.27.5#Reader.Read),
    method `Reader.Read`, Go 1.27 documentation, 2026.

[^zip]:
    PKWARE,
    [_.ZIP File Format Specification_](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT),
    version 6.3.11, section 4.3.6, "Overall .ZIP file format".

## Further reading

- The documentation of the package [`io`](https://pkg.go.dev/io). It's short,
  and the comment on `Reader` is the best page of it.
- Damien Neil's article on `os.Root`, cited above. Read it for the attacks, and
  for how many careful checks they get past.
- The Linux manual pages for `rename` and `fsync`, cited above, before you write
  your own `Save`.
- The documentation of [`testing/iotest`](https://pkg.go.dev/testing/iotest), a
  small collection of readers with bad manners.
