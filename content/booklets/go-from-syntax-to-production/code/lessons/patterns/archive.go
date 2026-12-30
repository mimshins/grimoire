package patterns

import (
	"context"
	"time"
)

// Archive reads trips from the old files. It is safe for concurrent use and
// reads at most eight months at a time, whoever asks.
type Archive struct {
	slots chan struct{}
	read  func(ctx context.Context, customer int, m time.Month) (int, error)
}

// NewArchive returns an Archive that reads with read.
func NewArchive(
	read func(ctx context.Context, customer int, m time.Month) (int, error),
) *Archive {
	return &Archive{slots: make(chan struct{}, 8), read: read}
}

// Month returns how many meters couriers rode for a customer in a month.
func (a *Archive) Month(
	ctx context.Context, customer int, m time.Month,
) (int, error) {
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	case <-ctx.Done():
		return 0, ctx.Err()
	}
	return a.read(ctx, customer, m)
}
