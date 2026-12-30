package channels

import (
	"errors"
	"io"
	"os"
	"strings"
	"sync"
	"testing"
)

func ExampleJournal() {
	j := NewJournal(os.Stdout)
	j.Add("1048211 Aya no")
	j.Add("1048211 Wim yes")
	if err := j.Close(); err != nil {
		os.Stdout.WriteString(err.Error())
	}
	// Output:
	// 1048211 Aya no
	// 1048211 Wim yes
}

type fullDisk struct{}

func (fullDisk) Write([]byte) (int, error) { return 0, errors.New("disk full") }

func TestJournalKeepsAcceptingAfterAnError(t *testing.T) {
	j := NewJournal(fullDisk{})
	for range 3 {
		j.Add("x")
	}
	if err := j.Close(); err == nil {
		t.Error("Close = nil, want the write error")
	}
}

func TestLedger(t *testing.T) {
	var b strings.Builder
	l := NewLedger(&b)
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			if err := l.Add("1048211 Wim yes"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if got := strings.Count(b.String(), "1048211 Wim yes\n"); got != 50 {
		t.Errorf("%d whole lines, want 50", got)
	}
}

func BenchmarkJournal(b *testing.B) {
	j := NewJournal(io.Discard)
	for b.Loop() {
		j.Add("1048211 Wim yes")
	}
	j.Close()
}

func BenchmarkLedger(b *testing.B) {
	l := NewLedger(io.Discard)
	for b.Loop() {
		l.Add("1048211 Wim yes")
	}
}

func BenchmarkGoroutine(b *testing.B) {
	var wg sync.WaitGroup
	for b.Loop() {
		wg.Go(func() {})
		wg.Wait()
	}
}
