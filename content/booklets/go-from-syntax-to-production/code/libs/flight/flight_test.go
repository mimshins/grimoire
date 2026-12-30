package flight

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestManyAskOneRoute(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var routes atomic.Int64
		e := NewEstimates(func(context.Context, string) (time.Duration, error) {
			routes.Add(1)
			time.Sleep(200 * time.Millisecond)
			return 8 * time.Minute, nil
		})
		var wg sync.WaitGroup
		for range 300 {
			wg.Go(func() {
				got, err := e.For(t.Context(), "harbor")
				if got != 8*time.Minute || err != nil {
					t.Errorf("got %v, %v", got, err)
				}
			})
		}
		wg.Wait()
		if routes.Load() != 1 {
			t.Errorf("worked out %d routes, want 1", routes.Load())
		}
	})
}

func TestFirstCallerLeaves(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := NewEstimates(func(ctx context.Context, _ string) (time.Duration, error) {
			select {
			case <-ctx.Done():
				return 0, ctx.Err()
			case <-time.After(200 * time.Millisecond):
				return 8 * time.Minute, nil
			}
		})
		impatient, leave := context.WithCancel(t.Context())
		var wg sync.WaitGroup
		wg.Go(func() {
			if _, err := e.For(impatient, "harbor"); !errors.Is(err, context.Canceled) {
				t.Errorf("impatient caller got %v", err)
			}
		})
		synctest.Wait()
		wg.Go(func() {
			if got, err := e.For(t.Context(), "harbor"); got != 8*time.Minute || err != nil {
				t.Errorf("patient caller got %v, %v", got, err)
			}
		})
		synctest.Wait()
		leave()
		wg.Wait()
	})
}
