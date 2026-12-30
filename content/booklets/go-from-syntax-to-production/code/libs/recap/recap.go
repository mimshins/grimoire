// Package recap adds up a customer's year with errgroup. It belongs to chapter
// 10.
package recap

import (
	"context"
	"fmt"
	"time"

	"golang.org/x/sync/errgroup"
)

// ReadMonth returns the meters that couriers rode for a customer in a month.
type ReadMonth func(
	ctx context.Context, customer int, m time.Month,
) (int, error)

// Recap returns the meters that couriers rode for a customer, by month.
func Recap(
	ctx context.Context, customer int, read ReadMonth,
) ([]int, error) {
	meters := make([]int, 12)
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(4)
	for i := range meters {
		m := time.Month(i + 1)
		g.Go(func() error {
			n, err := read(ctx, customer, m)
			if err != nil {
				return fmt.Errorf("%s: %w", m, err)
			}
			meters[i] = n
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return nil, fmt.Errorf("recap: %w", err)
	}
	return meters, nil
}
