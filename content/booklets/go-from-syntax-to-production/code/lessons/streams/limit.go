package streams

import (
	"errors"
	"io"
)

// ErrTooLarge says that a stream had more bytes than its reader accepts.
var ErrTooLarge = errors.New("too large")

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
