package memory

import (
	"bytes"
	"fmt"
	"io"
	"sync"
)

// Events writes positions in the format that a customer's browser reads.
type Events struct{ buffers sync.Pool }

// NewEvents returns a writer of events.
func NewEvents() *Events {
	return &Events{buffers: sync.Pool{New: func() any { return new(bytes.Buffer) }}}
}

// Write sends one position to w.
func (e *Events) Write(w io.Writer, courier int, p Position) error {
	b := e.buffers.Get().(*bytes.Buffer)
	defer e.buffers.Put(b)
	b.Reset() // it still holds somebody else's event
	return write(w, b, courier, p)
}

func write(w io.Writer, b *bytes.Buffer, courier int, p Position) error {
	fmt.Fprintf(b, "event: position\ndata: %d %.5f %.5f\n\n", courier, p.Lat, p.Lng)
	if _, err := w.Write(b.Bytes()); err != nil {
		return fmt.Errorf("sending position: %w", err)
	}
	return nil
}
