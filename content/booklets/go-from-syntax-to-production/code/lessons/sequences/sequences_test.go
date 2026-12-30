package sequences

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"iter"
	"maps"
	"os"
	"reflect"
	"runtime"
	"runtime/pprof"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// newArchive holds total shifts in pages of 500, one long shift in every 24,
// and counts the requests it gets. It fails from request failAt on, unless
// failAt is 0.
func newArchive(total, failAt int) (*Archive, *int) {
	const perPage = 500
	newest := time.Date(2027, 1, 10, 22, 0, 0, 0, time.UTC)
	requests := new(int)
	return &Archive{Fetch: func(ctx context.Context, cursor string) (Page, error) {
		if err := ctx.Err(); err != nil {
			return Page{}, err
		}
		*requests++
		if failAt > 0 && *requests >= failAt {
			return Page{}, errors.New("503 Service Unavailable")
		}
		from := 0
		if cursor != "" {
			var err error
			if from, err = strconv.Atoi(cursor); err != nil {
				return Page{}, err
			}
		}
		var page Page
		for i := from; i < min(from+perPage, total); i++ {
			s := Shift{
				ID: total - i, Courier: 200 + (i*7)%40,
				Start: newest.Add(-time.Duration(i) * 10 * time.Minute), Length: 6 * time.Hour,
			}
			if i%24 == 4 {
				s.Length = 11 * time.Hour
			}
			page.Shifts = append(page.Shifts, s)
		}
		if from+perPage < total {
			page.Next = strconv.Itoa(from + perPage)
		}
		return page, nil
	}}, requests
}

func Example_loadAll() {
	ctx := context.Background()
	archive, requests := newArchive(200_000, 0)

	shifts, err := archive.LoadAll(ctx)
	if err != nil {
		fmt.Println(err)
		return
	}
	printed := 0
	for _, s := range shifts {
		if s.Length <= 10*time.Hour {
			continue
		}
		fmt.Println(s)
		if printed++; printed == 10 {
			break
		}
	}
	fmt.Println(len(shifts), "shifts,", *requests, "requests")
	// Output:
	// Jan 10 21:20  courier 228  11h0m0s
	// Jan 10 17:20  courier 236  11h0m0s
	// Jan 10 13:20  courier 204  11h0m0s
	// Jan 10 09:20  courier 212  11h0m0s
	// Jan 10 05:20  courier 220  11h0m0s
	// Jan 10 01:20  courier 228  11h0m0s
	// Jan  9 21:20  courier 236  11h0m0s
	// Jan  9 17:20  courier 204  11h0m0s
	// Jan  9 13:20  courier 212  11h0m0s
	// Jan  9 09:20  courier 220  11h0m0s
	// 200000 shifts, 400 requests
}

func Example_report() {
	ctx := context.Background()
	archive, requests := newArchive(200_000, 0)

	printed := 0
	for s, err := range archive.Shifts(ctx) {
		if err != nil {
			fmt.Println(err)
			return
		}
		if s.Length <= 10*time.Hour {
			continue
		}
		fmt.Println(s)
		if printed++; printed == 10 {
			break
		}
	}
	fmt.Println(*requests, "request")
	// Output:
	// Jan 10 21:20  courier 228  11h0m0s
	// Jan 10 17:20  courier 236  11h0m0s
	// Jan 10 13:20  courier 204  11h0m0s
	// Jan 10 09:20  courier 212  11h0m0s
	// Jan 10 05:20  courier 220  11h0m0s
	// Jan 10 01:20  courier 228  11h0m0s
	// Jan  9 21:20  courier 236  11h0m0s
	// Jan  9 17:20  courier 204  11h0m0s
	// Jan  9 13:20  courier 212  11h0m0s
	// Jan  9 09:20  courier 220  11h0m0s
	// 1 request
}

func Example_adapters() {
	ctx := context.Background()
	archive, requests := newArchive(200_000, 0)

	long := func(s Shift) bool { return s.Length > 10*time.Hour }
	for s, err := range Take(Where(archive.Shifts(ctx), long), 2) {
		if err != nil {
			fmt.Println(err)
			return
		}
		fmt.Println(s)
	}
	fmt.Println(*requests, "request")
	// Output:
	// Jan 10 21:20  courier 228  11h0m0s
	// Jan 10 17:20  courier 236  11h0m0s
	// 1 request
}

func TestTenLongShiftsNeedOneRequest(t *testing.T) {
	archive, requests := newArchive(200_000, 0)
	long := func(s Shift) bool { return s.Length > 10*time.Hour }
	shifts, err := Collect(Take(Where(archive.Shifts(t.Context()), long), 10))
	if err != nil || len(shifts) != 10 || *requests != 1 {
		t.Errorf("%d shifts, %d requests, %v, want 10, 1, nil", len(shifts), *requests, err)
	}
}

func Example_trace() {
	nearby := func(yield func(string) bool) {
		for _, name := range []string{"Aya", "Wim", "Joost"} {
			fmt.Println("looking up", name)
			if !yield(name) {
				fmt.Println("told to stop")
				return
			}
		}
	}

	for name := range nearby {
		fmt.Println("  offering to", name)
		if name == "Wim" {
			break
		}
	}
	fmt.Println("done")
	// Output:
	// looking up Aya
	//   offering to Aya
	// looking up Wim
	//   offering to Wim
	// told to stop
	// done
}

func Example_byHand() {
	nearby := slices.Values([]string{"Aya", "Wim", "Joost"})
	nearby(func(name string) bool {
		fmt.Println("  offering to", name)
		if name == "Wim" {
			return false // break
		}
		return true // on to the next one
	})
	// Output:
	//   offering to Aya
	//   offering to Wim
}

func Example_ignoredFalse() {
	defer func() { fmt.Println(recover()) }()
	nearby := func(yield func(string) bool) {
		for _, name := range []string{"Aya", "Wim", "Joost"} {
			yield(name)
		}
	}
	for name := range nearby {
		if name == "Wim" {
			break
		}
	}
	// Output: runtime error: range function continued iteration after function for loop body returned false
}

func Example_keptYield() {
	defer func() { fmt.Println(recover()) }()
	var kept func(string) bool
	nearby := func(yield func(string) bool) { kept = yield }
	for range nearby {
	}
	kept("Aya")
	// Output: runtime error: range function continued iteration after whole loop exit
}

func Example_swallowedPanic() {
	defer func() { fmt.Println(recover()) }()
	nearby := func(yield func(string) bool) {
		defer func() { recover() }()
		yield("Aya")
	}
	for range nearby {
		panic("no such courier")
	}
	// Output: runtime error: range function recovered a loop body panic and did not resume panicking
}

func Example_zones() {
	city := &Zone{Name: "city", Parts: []*Zone{
		{Name: "north", Parts: []*Zone{{Name: "harbor"}, {Name: "docks"}}},
		{Name: "south"},
	}}
	for z := range city.All() {
		fmt.Println(z.Name)
		if z.Name == "harbor" {
			break
		}
	}
	// Output:
	// city
	// north
	// harbor
}

func Example_atFirst() {
	ctx := context.Background()
	archive, requests := newArchive(200_000, 3)

	shifts := archive.ShiftsAtFirst(ctx)
	fmt.Println(*requests, "requests")
	count := 0
	for range shifts {
		count++
	}
	fmt.Println(count, "shifts")
	// Output:
	// 0 requests
	// 1000 shifts
}

func Example_pairIgnored() {
	ctx := context.Background()
	archive, _ := newArchive(200_000, 3)

	count := 0
	for range archive.Shifts(ctx) {
		count++
	}
	fmt.Println(count, "shifts")
	// Output: 1001 shifts
}

func Example_thenErr() {
	ctx := context.Background()
	archive, _ := newArchive(200_000, 3)

	shifts, failed := archive.ShiftsThenErr(ctx)
	count := 0
	for range shifts {
		count++
	}
	fmt.Println(count, "shifts")
	if err := failed(); err != nil {
		fmt.Println(err)
	}
	// Output:
	// 1000 shifts
	// archive page "1000": 503 Service Unavailable
}

func Example_reader() {
	ctx := context.Background()
	archive, _ := newArchive(200_000, 3)

	r := archive.Reader()
	count := 0
	for range r.All(ctx) {
		count++
	}
	fmt.Println(count, r.Err())
	// Output: 1000 archive page "1000": 503 Service Unavailable
}

func TestReaderForgetsAnOldError(t *testing.T) {
	archive, _ := newArchive(1200, 0)
	fetch, failed := archive.Fetch, false
	archive.Fetch = func(ctx context.Context, cursor string) (Page, error) {
		if cursor != "" && !failed {
			failed = true
			return Page{}, errors.New("503 Service Unavailable")
		}
		return fetch(ctx, cursor)
	}
	r := archive.Reader()
	for range r.All(t.Context()) {
	}
	if r.Err() == nil {
		t.Error("no error after the first loop, want one")
	}
	for range r.All(t.Context()) {
	}
	if err := r.Err(); err != nil {
		t.Errorf("error %v after a good loop, want nil", err)
	}
}

func TestExportNamesTheFileInAReadError(t *testing.T) {
	path := t.TempDir() + "/long.txt"
	line := strings.Repeat("x", bufio.MaxScanTokenSize+1)
	if err := os.WriteFile(path, []byte(line), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := Collect(Export(path))
	if !errors.Is(err, bufio.ErrTooLong) || !strings.Contains(err.Error(), path) {
		t.Errorf("error %v, want bufio.ErrTooLong with the path", err)
	}
}

func TestCollectStopsAtTheFirstError(t *testing.T) {
	archive, _ := newArchive(2000, 3)
	if shifts, err := Collect(archive.Shifts(t.Context())); err == nil || shifts != nil {
		t.Errorf("Collect = %d shifts, %v, want no shifts and an error", len(shifts), err)
	}
	archive, _ = newArchive(1200, 0)
	shifts, err := Collect(archive.Shifts(t.Context()))
	if err != nil || len(shifts) != 1200 {
		t.Errorf("Collect = %d shifts, %v, want 1200 and no error", len(shifts), err)
	}
}

func TestShiftsReportsACanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	archive, _ := newArchive(2000, 0)
	count := 0
	var last error
	for _, err := range archive.Shifts(ctx) {
		cancel()
		count++
		last = err
	}
	if count != 501 || !errors.Is(last, context.Canceled) {
		t.Errorf("%d pairs, last error %v, want 501 and context.Canceled", count, last)
	}
}

func Example_cleanup() {
	lookup := func(yield func(string) bool) {
		fmt.Println("open")
		defer fmt.Println("close")
		for _, name := range []string{"Aya", "Wim", "Joost"} {
			if !yield(name) {
				return
			}
		}
	}
	for name := range lookup {
		defer fmt.Println("the body's defer for", name)
		if name == "Wim" {
			break
		}
	}
	fmt.Println("after the loop")
	// Output:
	// open
	// close
	// after the loop
	// the body's defer for Wim
	// the body's defer for Aya
}

func TestExport(t *testing.T) {
	const path = "testdata/shifts-2023.txt"
	var ids []int
	var last error
	for s, err := range Export(path) {
		ids, last = append(ids, s.ID), err
	}
	if !slices.Equal(ids, []int{88120, 88119, 0}) || last == nil {
		t.Errorf("ids %v, last error %v, want two shifts and then an error", ids, last)
	}
	for _, err := range Export(path + ".gone") {
		if !errors.Is(err, os.ErrNotExist) {
			t.Errorf("error %v, want os.ErrNotExist", err)
		}
	}
}

func Example_closedTooEarly() {
	shifts, err := ExportTooEarly("testdata/shifts-2023.txt")
	fmt.Println(err)
	for _, err := range shifts {
		fmt.Println(err)
	}
	// Output:
	// <nil>
	// read testdata/shifts-2023.txt: file already closed
}

func Example_export() {
	for s, err := range Export("testdata/shifts-2023.txt") {
		if err != nil {
			fmt.Println(err)
			break
		}
		fmt.Println(s)
	}
	// Output:
	// Mar  4 17:00  courier 212  7h30m0s
	// Mar  4 16:45  courier 204  11h0m0s
	// shift "88118;212;yesterday;6h": parsing time "yesterday" as "2006-01-02T15:04:05Z07:00": cannot parse "yesterday" as "2006"
}

func Example_twice() {
	parts := strings.SplitSeq("Wim,Aya,Joost", ",")
	fmt.Println(slices.Collect(parts))
	fmt.Println(slices.Collect(parts))
	// Output:
	// [Wim Aya Joost]
	// [Joost]
}

func TestSecondLoop(t *testing.T) {
	for name, tt := range map[string]struct {
		seq  iter.Seq[string]
		want int
	}{
		"Lines":     {strings.Lines("Wim\nAya\nJoost\n"), 0},
		"SplitSeq":  {strings.SplitSeq("Wim,Aya,Joost", ","), 1},
		"FieldsSeq": {strings.FieldsSeq("Wim Aya Joost"), 3},
	} {
		_ = slices.Collect(tt.seq)
		if got := len(slices.Collect(tt.seq)); got != tt.want {
			t.Errorf("%s: %d values in the second loop, want %d", name, got, tt.want)
		}
	}
}

func Example_againAfterBreak() {
	for _, seq := range []iter.Seq[string]{
		strings.SplitSeq("Wim,Aya,Joost", ","),
		strings.Lines("Wim\nAya\nJoost\n"),
	} {
		for range seq {
			break
		}
		fmt.Printf("%q\n", slices.Collect(seq))
	}
	// Output:
	// ["Wim" "Aya" "Joost"]
	// ["Aya\n" "Joost\n"]
}

func Example_twoLoopsTwoFetches() {
	archive, requests := newArchive(1000, 0)
	shifts := archive.Shifts(context.Background())
	fmt.Println(*requests)
	for range shifts {
	}
	for range shifts {
	}
	fmt.Println(*requests)
	// Output:
	// 0
	// 4
}

func Example_library() {
	since := map[string]int{"Wim": 17, "Aya": 16, "Joost": 18}
	fmt.Println(slices.Sorted(maps.Keys(since)))
	fmt.Println(slices.Max(slices.Collect(maps.Values(since))))
	for i, name := range slices.Backward([]string{"Aya", "Wim"}) {
		fmt.Println(i, name)
	}
	for line := range strings.Lines("Wim\nAya\n") {
		fmt.Printf("%q\n", line)
	}
	for f := range reflect.TypeFor[Shift]().Fields() {
		fmt.Println(f.Name, f.Type)
	}
	// Output:
	// [Aya Joost Wim]
	// 18
	// 1 Wim
	// 0 Aya
	// "Wim\n"
	// "Aya\n"
	// ID int
	// Courier int
	// Start time.Time
	// Length time.Duration
}

func Example_takeGreedy() {
	ctx := context.Background()
	for name, take := range map[string]func(iter.Seq2[Shift, error], int) iter.Seq2[Shift, error]{
		"Take": Take[Shift], "TakeGreedy": TakeGreedy[Shift],
	} {
		archive, requests := newArchive(200_000, 0)
		first := take(archive.Shifts(ctx), 500)
		a, _ := Collect(first)
		n := *requests
		b, _ := Collect(first)
		fmt.Println(name, len(a), "shifts,", n, "requests, then", len(b))
	}
	// Unordered output:
	// Take 500 shifts, 1 requests, then 500
	// TakeGreedy 500 shifts, 2 requests, then 0
}

// Stream shows that a generic method (Go 1.27) can make a chain.
type Stream[V any] iter.Seq[V]

func (s Stream[V]) Map[U any](f func(V) U) Stream[U] {
	return func(yield func(U) bool) {
		for v := range s {
			if !yield(f(v)) {
				return
			}
		}
	}
}

func Example_stream() {
	names := Stream[string](slices.Values([]string{"Aya", "Wim", "Joost"}))
	for n := range names.Map(func(s string) int { return len(s) }) {
		fmt.Print(n, " ")
	}
	// Output: 3 3 5
}

func TestShiftIs48Bytes(t *testing.T) {
	if got := reflect.TypeFor[Shift]().Size(); got != 48 {
		t.Errorf("a Shift takes %d bytes, the chapter says 48", got)
	}
}

func Example_missing() {
	old := slices.Values([]int{5010, 5011, 5012, 5013, 5014})
	dispatch := slices.Values([]int{5010, 5012, 5013, 5015})
	for id := range Missing(old, dispatch) {
		fmt.Println(id)
	}
	// Output:
	// 5011
	// 5014
}

func TestMissing(t *testing.T) {
	for _, tt := range []struct{ want, have, missing []int }{
		{nil, nil, nil},
		{[]int{1, 2}, nil, []int{1, 2}},
		{nil, []int{1, 2}, nil},
		{[]int{1, 4, 6}, []int{2, 3, 4, 8}, []int{1, 6}},
		{[]int{5}, []int{1, 2, 3}, []int{5}},
	} {
		missing := Missing(slices.Values(tt.want), slices.Values(tt.have))
		if got := slices.Collect(missing); !slices.Equal(got, tt.missing) {
			t.Errorf("Missing(%v, %v) = %v, want %v", tt.want, tt.have, got, tt.missing)
		}
		for range missing {
			break
		}
	}
}

func Example_pull() {
	names := slices.Values([]string{"Aya", "Wim"})
	next, stop := iter.Pull(names)
	defer stop()
	fmt.Println(next())
	fmt.Println(next())
	fmt.Println(next())
	// Output:
	// Aya true
	// Wim true
	//  false
}

func Example_pullWithoutStop() {
	names := slices.Values([]string{"Aya", "Wim"})
	before := runtime.NumGoroutine()
	var stops []func()
	for range 1000 {
		next, stop := iter.Pull(names)
		next()
		stops = append(stops, stop)
	}
	fmt.Println(runtime.NumGoroutine() - before)
	for _, stop := range stops {
		stop()
	}
	fmt.Println(runtime.NumGoroutine() - before)
	// Output:
	// 1000
	// 0
}

// The goroutine leak profile of Go 1.27 doesn't list a Pull without its stop.
func TestLeakProfileMissesPull(t *testing.T) {
	names := slices.Values([]string{"Aya", "Wim"})
	before := runtime.NumGoroutine()
	for range 10 {
		next, _ := iter.Pull(names)
		next()
	}
	if got := runtime.NumGoroutine() - before; got != 10 {
		t.Errorf("%d goroutines more, want 10", got)
	}
	var profile strings.Builder
	if err := pprof.Lookup("goroutineleak").WriteTo(&profile, 1); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(profile.String(), "total 0") {
		t.Errorf("the profile lists them now:\n%s", profile.String())
	}
}

func Example_board() {
	var board Board
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	board.SignOn("Wim", now.Add(-13*time.Hour))
	board.SignOn("Aya", now.Add(-2*time.Hour))

	for name, since := range board.OnDuty() {
		if now.Sub(since) > 12*time.Hour {
			board.SignOff(name)
		}
	}
	fmt.Println(slices.Sorted(maps.Keys(board.OnDuty())))
	// Output: [Aya]
}
