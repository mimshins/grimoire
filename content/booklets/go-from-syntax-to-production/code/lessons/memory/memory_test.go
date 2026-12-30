package memory

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func Example_tracker() {
	var t Tracker
	var wg sync.WaitGroup
	for courier := range 4 {
		wg.Go(func() {
			for range 100_000 {
				t.Report(courier, Position{52.09, 5.12})
			}
		})
	}
	wg.Wait()
	fmt.Println("sent 400000, received", t.Received())
	// Output: sent 400000, received 400000
}

func TestReportAtOnce(t *testing.T) {
	var tr Tracker
	var wg sync.WaitGroup
	for courier := range 4 {
		wg.Go(func() {
			for range 1000 {
				tr.Report(courier, Position{})
			}
		})
	}
	wg.Wait()
	if got := tr.Received(); got != 4000 {
		t.Errorf("received %d, want 4000", got)
	}
}

func Example_ready() {
	var zones []string
	ready := make(chan struct{})
	go func() {
		zones = []string{"north", "harbor"}
		close(ready)
	}()
	<-ready
	fmt.Println(zones)
	// Output: [north harbor]
}

func Example_checkThenAct() {
	board := NewBoard()

	wimSees := board.Taken(1047655) // Wim taps "accept"
	ayaSees := board.Taken(1047655) // so does Aya, a moment later
	if !wimSees {
		board.Assign(1047655, "Wim")
		fmt.Println("Wim, the order is yours")
	}
	if !ayaSees {
		board.Assign(1047655, "Aya")
		fmt.Println("Aya, the order is yours")
	}
	// Output:
	// Wim, the order is yours
	// Aya, the order is yours
}

func Example_accept() {
	board := NewBoard()
	fmt.Println(board.Accept(1047655, "Wim"), board.Accept(1047655, "Aya"))
	fmt.Println(board.Holder(1047655))
	// Output:
	// true false
	// Wim
}

func TestAcceptOnce(t *testing.T) {
	board := NewBoard()
	var won atomic.Int64
	var wg sync.WaitGroup
	for i := range 50 {
		wg.Go(func() {
			if board.Accept(1047655, fmt.Sprint("courier ", i)) {
				won.Add(1)
			}
		})
	}
	wg.Wait()
	if won.Load() != 1 {
		t.Errorf("%d couriers got the order, want 1", won.Load())
	}
}

func TestMoveBothWays(t *testing.T) {
	wim := &Bag{courier: 212, orders: []int{1047659}}
	aya := &Bag{courier: 208, orders: []int{1047662}}
	var wg sync.WaitGroup
	for range 1000 {
		wg.Go(func() { Move(1047659, wim, aya) })
		wg.Go(func() { Move(1047662, aya, wim) })
		wg.Go(func() { Move(1047659, aya, wim) })
	}
	wg.Wait()
	all := slices.Sorted(slices.Values(slices.Concat(wim.orders, aya.orders)))
	if !slices.Equal(all, []int{1047659, 1047662}) {
		t.Errorf("orders after moving: %v", all)
	}
	if Move(1047659, wim, wim) {
		t.Error("moved an order to the bag it was in")
	}
}

func Example_results() {
	orders := []int{1048211, 1048212, 1048213}
	labels := make([]string, len(orders))
	var wg sync.WaitGroup
	for i, order := range orders {
		wg.Go(func() { labels[i] = fmt.Sprintf("bag for %d", order) })
	}
	wg.Wait()
	fmt.Println(strings.Join(labels, ", "))
	// Output: bag for 1048211, bag for 1048212, bag for 1048213
}

func Example_onceValue() {
	zones := sync.OnceValue(func() []string {
		fmt.Println("reading the zones")
		return []string{"north", "harbor"}
	})
	fmt.Println(len(zones()), len(zones()))
	// Output:
	// reading the zones
	// 2 2
}

func Example_onceError() {
	tries := 0
	zones := sync.OnceValues(func() ([]string, error) {
		tries++
		if tries == 1 {
			return nil, errors.New("database is starting")
		}
		return []string{"north", "harbor"}, nil
	})
	_, first := zones()
	_, second := zones()
	fmt.Println(first)
	fmt.Println(second)
	// Output:
	// database is starting
	// database is starting
}

func Example_oncePanic() {
	try := func(f func()) {
		defer func() { fmt.Println("recovered:", recover()) }()
		f()
	}
	var once sync.Once
	load := func() { panic("no zones") }
	try(func() { once.Do(load) })
	try(func() { once.Do(load) })

	loadOnce := sync.OnceFunc(load)
	try(loadOnce)
	try(loadOnce)
	// Output:
	// recovered: no zones
	// recovered: <nil>
	// recovered: no zones
	// recovered: no zones
}

func Example_radius() {
	r := NewRadius(map[string]int{"north": 1500, "harbor": 2500})
	fmt.Println(r.In("harbor"))
	r.Replace(map[string]int{"north": 1500, "harbor": 4000})
	fmt.Println(r.In("harbor"))
	// Output:
	// 2500
	// 4000
}

func TestRadiusWhileReplacing(t *testing.T) {
	r := NewRadius(map[string]int{"north": 1500})
	var wg sync.WaitGroup
	wg.Go(func() {
		for i := range 1000 {
			r.Replace(map[string]int{"north": 1500 + i})
		}
	})
	wg.Go(func() {
		for range 1000 {
			if got := r.In("north"); got < 1500 {
				t.Errorf("radius %d", got)
			}
		}
	})
	wg.Wait()
}

func Example_desk() {
	d := NewDesk()
	go d.Return("Wim")
	fmt.Println(d.Take())
	// Output: Wim
}

func Example_deskChannel() {
	free := make(chan string, 200)
	go func() { free <- "Wim" }()
	fmt.Println(<-free)
	// Output: Wim
}

func Example_syncMap() {
	var seen sync.Map
	_, before := seen.LoadOrStore("report-9f3", true)
	_, again := seen.LoadOrStore("report-9f3", true)
	fmt.Println(before, again)
	// Output: false true
}

func Example_events() {
	var out strings.Builder
	e := NewEvents()
	for range 2 {
		if err := e.Write(&out, 212, Position{52.0907, 5.1214}); err != nil {
			fmt.Println(err)
		}
	}
	fmt.Print(strings.ReplaceAll(out.String(), "\n\n", "\n"))
	// Output:
	// event: position
	// data: 212 52.09070 5.12140
	// event: position
	// data: 212 52.09070 5.12140
}

type storeFunc func(context.Context, map[int]Position) error

func (f storeFunc) Write(ctx context.Context, last map[int]Position) error { return f(ctx, last) }

func TestSaveDoesNotBlockReports(t *testing.T) {
	var tr Tracker
	tr.Report(212, Position{})
	err := tr.Save(t.Context(), storeFunc(func(context.Context, map[int]Position) error {
		tr.Report(212, Position{1, 1}) // would deadlock if Save held the lock
		return nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := tr.Received(); got != 2 {
		t.Errorf("received %d, want 2", got)
	}
}

func TestSlotsKeepTheLimit(t *testing.T) {
	s := NewSlots(10)
	var got atomic.Int64
	var wg sync.WaitGroup
	for range 100 {
		wg.Go(func() {
			if s.Reserve() {
				got.Add(1)
			}
		})
	}
	wg.Wait()
	if got.Load() != 10 {
		t.Errorf("reserved %d slots, want 10", got.Load())
	}
	s.Release()
	if !s.Reserve() {
		t.Error("no slot after a release")
	}
}

func Example_live() {
	var live atomic.Int64
	live.Add(1)
	live.Add(-1)
	n := live.Load()
	fmt.Println(n)
	// Output: 0
}
