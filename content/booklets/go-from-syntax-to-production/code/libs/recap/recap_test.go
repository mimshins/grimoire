package recap

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"golang.org/x/sync/errgroup"
)

var bram = []int{
	14200, 9800, 11300, 8700, 12100, 7400, 3200, 5100, 10900, 13600, 15200, 6100,
}

func read(ctx context.Context, _ int, m time.Month) (int, error) {
	select {
	case <-time.After(3300 * time.Millisecond):
		return bram[m-1], nil
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}

func TestRecap(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		got, err := Recap(t.Context(), 7741, read)
		if err != nil || !slices.Equal(got, bram) {
			t.Errorf("got %v, %v", got, err)
		}
		if took := time.Since(start); took != 9900*time.Millisecond {
			t.Errorf("took %v, want 9.9s", took)
		}
	})
}

func TestFirstErrorStopsTheRest(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		_, err := Recap(t.Context(), 7741,
			func(ctx context.Context, customer int, m time.Month) (int, error) {
				if m == time.March {
					time.Sleep(time.Second)
					return 0, errors.New("file is damaged")
				}
				return read(ctx, customer, m)
			})
		if fmt.Sprint(err) != "recap: March: file is damaged" {
			t.Errorf("got %v", err)
		}
		if took := time.Since(start); took != time.Second {
			t.Errorf("took %v, want 1s", took)
		}
	})
}

func Example_afterWait() {
	g, ctx := errgroup.WithContext(context.Background())
	g.Go(func() error { return nil })
	fmt.Println(g.Wait())
	fmt.Println(ctx.Err())
	// Output:
	// <nil>
	// context canceled
}
