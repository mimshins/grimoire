package channels

import (
	"fmt"
	"io"
	"sync"
)

// Journal writes one line per answer, from a goroutine of its own.
type Journal struct {
	lines   chan string
	written chan struct{}
	err     error // set by the goroutine, read after written is closed
}

// NewJournal starts the goroutine. The caller must call Close.
func NewJournal(w io.Writer) *Journal {
	j := &Journal{lines: make(chan string), written: make(chan struct{})}
	go j.write(w)
	return j
}

func (j *Journal) write(w io.Writer) {
	defer close(j.written)
	for line := range j.lines {
		if j.err != nil {
			continue // keep receiving, or Add would block forever
		}
		_, j.err = fmt.Fprintln(w, line)
	}
}

// Add hands over a line. It must not be called after Close.
func (j *Journal) Add(line string) { j.lines <- line }

// Close waits until the last line is written and returns the first error.
func (j *Journal) Close() error {
	close(j.lines)
	<-j.written
	return j.err
}

// Ledger does the work of Journal with a mutex.
type Ledger struct {
	mu sync.Mutex
	w  io.Writer
}

// NewLedger returns a Ledger that writes to w.
func NewLedger(w io.Writer) *Ledger { return &Ledger{w: w} }

// Add writes a line.
func (l *Ledger) Add(line string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	_, err := fmt.Fprintln(l.w, line)
	return err
}
