package photos

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

type run func(context.Context, []int, Steps) error

// versions has the numbers of the table in the chapter, for 200 photos.
var versions = map[string]struct {
	run   run
	took  time.Duration
	saves int
}{
	"one by one": {OneByOne, 54 * time.Second, 200},
	"one limit":  {OneLimit, 13500 * time.Millisecond, 200},
	"two limits": {TwoLimits, 3600 * time.Millisecond, 200},
	"pipeline":   {Pipeline, 2700 * time.Millisecond, 10},
}

func wait(ctx context.Context, d time.Duration) error {
	select {
	case <-time.After(d):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

type fake struct {
	mu            sync.Mutex
	shrinking     int
	mostShrinking int
	saves         int
	saved         []int
	fail          error // from the second save on
}

func (f *fake) steps() Steps {
	return Steps{
		Load: func(ctx context.Context, order int) (Photo, error) {
			return Photo{Order: order}, wait(ctx, 200*time.Millisecond)
		},
		Shrink: func(ctx context.Context, p Photo) (Photo, error) {
			f.mu.Lock()
			f.shrinking++
			f.mostShrinking = max(f.mostShrinking, f.shrinking)
			f.mu.Unlock()
			err := wait(ctx, 50*time.Millisecond)
			f.mu.Lock()
			f.shrinking--
			f.mu.Unlock()
			return p, err
		},
		Save: func(ctx context.Context, small ...Photo) error {
			if err := wait(ctx, 20*time.Millisecond); err != nil {
				return err
			}
			f.mu.Lock()
			defer f.mu.Unlock()
			f.saves++
			if f.fail != nil && f.saves > 1 {
				return f.fail
			}
			for _, p := range small {
				f.saved = append(f.saved, p.Order)
			}
			return nil
		},
	}
}

func orders() []int {
	var orders []int
	for i := range 205 {
		orders = append(orders, 1048000+i)
	}
	return orders
}

func TestVersions(t *testing.T) {
	for name, version := range versions {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				var f fake
				start := time.Now()
				if err := version.run(t.Context(), orders()[:200], f.steps()); err != nil {
					t.Fatal(err)
				}
				took := time.Since(start).Round(100 * time.Millisecond)
				if took != version.took || f.saves != version.saves {
					t.Errorf("took %v and %d saves, want %v and %d",
						took, f.saves, version.took, version.saves)
				}
				slices.Sort(f.saved)
				if !slices.Equal(f.saved, orders()[:200]) {
					t.Errorf("saved %v", f.saved)
				}
				if f.mostShrinking > 4 {
					t.Errorf("shrank %d at once", f.mostShrinking)
				}
			})
		})
	}
}

func TestLastBatchIsSaved(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var f fake
		if err := Pipeline(t.Context(), orders(), f.steps()); err != nil {
			t.Fatal(err)
		}
		if len(f.saved) != 205 || f.saves != 11 {
			t.Errorf("saved %d photos in %d batches", len(f.saved), f.saves)
		}
	})
}

// synctest fails a test that leaves goroutines behind.
func TestNothingIsLeftAfterAnError(t *testing.T) {
	full := errors.New("disk full")
	for name, version := range versions {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				f := fake{fail: full}
				if err := version.run(t.Context(), orders(), f.steps()); !errors.Is(err, full) {
					t.Errorf("got %v", err)
				}
			})
			synctest.Test(t, func(t *testing.T) {
				var f fake
				ctx, cancel := context.WithTimeout(t.Context(), time.Second)
				defer cancel()
				err := version.run(ctx, orders(), f.steps())
				if !errors.Is(err, context.DeadlineExceeded) {
					t.Errorf("got %v", err)
				}
			})
		})
	}
}
