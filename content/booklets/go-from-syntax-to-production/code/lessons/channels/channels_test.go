package channels

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func Example_meeting() {
	accepted := make(chan string)
	go func() {
		accepted <- "Wim"
	}()
	fmt.Println(<-accepted)
	// Output: Wim
}

func Example_closed() {
	answers := make(chan string, 2)
	answers <- "Aya"
	answers <- "Wim"
	close(answers)

	for range 3 {
		name, ok := <-answers
		fmt.Printf("%q %t\n", name, ok)
	}
	// Output:
	// "Aya" true
	// "Wim" true
	// "" false
}

// firstBuffered cannot leak a goroutine whose courier answers.
func firstBuffered(couriers []string, ask func(string) bool) string {
	accepted := make(chan string, len(couriers))
	for _, name := range couriers {
		go func() {
			if ask(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}

func TestFirstBufferedEndsItsGoroutines(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		got := firstBuffered(couriers, func(string) bool { return true })
		if !slices.Contains(couriers, got) {
			t.Errorf("got %q", got)
		}
	})
}

// firstOrNobody returns false when every courier has said no.
func firstOrNobody(couriers []string, ask func(string) bool) (string, bool) {
	accepted := make(chan string, len(couriers))
	var asking sync.WaitGroup
	for _, name := range couriers {
		asking.Go(func() {
			if ask(name) {
				accepted <- name
			}
		})
	}
	go func() {
		asking.Wait()
		close(accepted)
	}()
	name, ok := <-accepted
	return name, ok
}

func Example_nobody() {
	no := func(string) bool { return false }
	name, ok := firstOrNobody(couriers, no)
	fmt.Printf("%q %t\n", name, ok)
	// Output: "" false
}

func TestOneNo(t *testing.T) {
	onlyJoost := func(name string) bool { return name == "Joost" }
	name, ok := firstOrNobody(couriers, onlyJoost)
	if name != "Joost" || !ok {
		t.Errorf("got %q, %t", name, ok)
	}
}

func Example_nilInSelect() {
	north, south := make(chan string, 2), make(chan string, 1)
	north <- "Aya"
	north <- "Wim"
	south <- "Hamza"
	close(north)
	close(south)

	var names []string
	for north != nil || south != nil {
		select {
		case name, ok := <-north:
			if !ok {
				north = nil // this case can't be chosen again
				continue
			}
			names = append(names, name)
		case name, ok := <-south:
			if !ok {
				south = nil
				continue
			}
			names = append(names, name)
		}
	}
	slices.Sort(names)
	fmt.Println(names)
	// Output: [Aya Hamza Wim]
}

func Example_broadcast() {
	done := make(chan struct{})
	var waiting sync.WaitGroup
	for range 3 {
		waiting.Go(func() { <-done })
	}
	close(done)
	waiting.Wait()
	fmt.Println("all three went home")
	// Output: all three went home
}

func Example_default() {
	accepted := make(chan string)
	select {
	case name := <-accepted:
		fmt.Println(name)
	default:
		fmt.Println("nobody yet")
	}
	// Output: nobody yet
}

// TestTimeoutInLoop has three couriers say no, 25 seconds apart.
func TestTimeoutInLoop(t *testing.T) {
	answer := func(answers chan<- bool) {
		for range 3 {
			time.Sleep(25 * time.Second)
			answers <- false
		}
	}
	perAnswer := func(answers <-chan bool) {
		for range 3 {
			select {
			case <-answers:
			case <-time.After(30 * time.Second):
				return
			}
		}
	}
	overall := func(answers <-chan bool) {
		timeout := time.After(30 * time.Second)
		for range 3 {
			select {
			case <-answers:
			case <-timeout:
				return
			}
		}
	}
	for _, tt := range []struct {
		name string
		wait func(<-chan bool)
		want time.Duration
	}{
		{"per answer", perAnswer, 75 * time.Second},
		{"overall", overall, 30 * time.Second},
	} {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				answers := make(chan bool, 3)
				go answer(answers)
				start := time.Now()
				tt.wait(answers)
				if took := time.Since(start); took != tt.want {
					t.Errorf("waited %v, want %v", took, tt.want)
				}
				time.Sleep(time.Minute) // until the last answer is in
			})
		})
	}
}

var errBusy = errors.New("busy")

func submit(jobs chan<- int, job int) error {
	select {
	case jobs <- job:
		return nil
	default:
		return errBusy
	}
}

func TestSubmit(t *testing.T) {
	jobs := make(chan int, 1)
	if err := submit(jobs, 1); err != nil {
		t.Error(err)
	}
	if err := submit(jobs, 2); err != errBusy {
		t.Errorf("submit to a full channel = %v, want errBusy", err)
	}
}

// TestTable checks the chapter's table of channel operations. The cells that
// say "blocks forever" are checked as cases of a select with a default.
func TestTable(t *testing.T) {
	panics := func(name, want string, op func()) {
		t.Helper()
		defer func() {
			if got := fmt.Sprint(recover()); got != want {
				t.Errorf("%s: panic %q, want %q", name, got, want)
			}
		}()
		op()
	}

	var none chan int
	closed := make(chan int, 2)
	closed <- 7
	close(closed)

	panics("close nil", "close of nil channel", func() { close(none) })
	panics("send closed", "send on closed channel", func() { closed <- 1 })
	panics("send closed in select", "send on closed channel", func() {
		select {
		case closed <- 1:
		default:
		}
	})
	panics("close closed", "close of closed channel", func() { close(closed) })
	if len(none) != 0 || cap(none) != 0 || len(closed) != 1 || cap(closed) != 2 {
		t.Error("len or cap")
	}
	if v, ok := <-closed; v != 7 || !ok {
		t.Error("a closed channel should deliver what is left")
	}
	if v, ok := <-closed; v != 0 || ok {
		t.Error("then the zero value and false")
	}
	for range closed {
		t.Error("range over a closed, empty channel should end")
	}
	select {
	case none <- 1:
		t.Error("sent to nil")
	case <-none:
		t.Error("received from nil")
	default:
	}
}
