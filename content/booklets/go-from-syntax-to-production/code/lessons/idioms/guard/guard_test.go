package guard

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func TestBulkhead(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := NewBulkhead(2)
		slow := func(context.Context) error { time.Sleep(time.Minute); return nil }
		for range 2 {
			go b.Do(t.Context(), slow)
		}
		synctest.Wait()
		start := time.Now()
		if err := b.Do(t.Context(), slow); !errors.Is(err, ErrFull) || time.Since(start) != 0 {
			t.Errorf("%v after %v", err, time.Since(start))
		}
		time.Sleep(2 * time.Minute)
		if err := b.Do(t.Context(), slow); err != nil {
			t.Error(err)
		}
	})
}

// evening sends 150 requests a second for 20 seconds to a handler that needs
// one of ten connections for 100 ms, so it can do 100 a second. A customer
// waits for two seconds. It returns how many got an answer in time, by second.
func evening(t *testing.T, wrap func(http.Handler) http.Handler, listen bool) []int {
	perSecond := make([]int, 20)
	synctest.Test(t, func(t *testing.T) {
		pool := make(chan struct{}, 10)
		h := wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var gone <-chan struct{}
			if listen {
				gone = r.Context().Done()
			}
			select {
			case pool <- struct{}{}:
			case <-gone:
				return
			}
			time.Sleep(100 * time.Millisecond)
			<-pool
			w.WriteHeader(http.StatusNoContent)
		}))
		good := make(chan int, 3000)
		start := time.Now()
		var customers sync.WaitGroup
		for range 3000 {
			customers.Go(func() {
				ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
				defer cancel()
				w := httptest.NewRecorder()
				h.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/track/K7QX", nil))
				if w.Code == http.StatusNoContent && ctx.Err() == nil {
					good <- int(time.Since(start) / time.Second)
				}
			})
			time.Sleep(time.Second / 150)
		}
		customers.Wait()
		close(good)
		for second := range good {
			if second < len(perSecond) {
				perSecond[second]++
			}
		}
	})
	return perSecond
}

func TestEvening(t *testing.T) {
	nothing := func(h http.Handler) http.Handler { return h }
	shed := func(h http.Handler) http.Handler { return Shed(20, h) }
	show := func(name string, perSecond []int) {
		t.Logf("%-17s %s", name, strings.Trim(fmt.Sprint(perSecond), "[]"))
	}
	queue := evening(t, nothing, false)
	show("everybody waits", queue)
	show("leavers noticed", evening(t, nothing, true))
	limited := evening(t, shed, true)
	show("20 inside", limited)
	if queue[19] > 10 || limited[19] < 95 {
		t.Error("the page says otherwise")
	}
}
