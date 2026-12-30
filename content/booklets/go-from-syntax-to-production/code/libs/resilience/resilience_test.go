package resilience

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/failsafe-go/failsafe-go/circuitbreaker"
	"github.com/sony/gobreaker/v2"
)

var errDown = errors.New("503")

func TestBreaker(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var out bytes.Buffer
		b := NewBreaker(slog.New(slog.NewTextHandler(&out, nil)))
		calls := 0
		answer := errDown
		send := func() (string, error) { calls++; return "sent", answer }

		answer = ErrBadNumber
		for range 20 {
			b.Execute(send)
		}
		if b.State() != gobreaker.StateClosed || calls != 20 {
			t.Fatalf("%v after %d bad numbers", b.State(), calls)
		}
		answer, calls = errDown, 0
		var err error
		for range 100 {
			_, err = b.Execute(send)
		}
		t.Log(calls, "calls,", err)
		if calls != 5 || !errors.Is(err, gobreaker.ErrOpenState) {
			t.Errorf("%d calls, %v", calls, err)
		}
		time.Sleep(31 * time.Second)
		answer = nil
		if _, err := b.Execute(send); err != nil || b.State() != gobreaker.StateClosed {
			t.Errorf("%v, %v", err, b.State())
		}
		t.Log("\n" + out.String())
	})
}

func TestPolicies(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		texts := NewPolicies()
		calls := 0
		send := func() (string, error) { calls++; return "", errDown }
		_, first := texts.Get(send)
		_, second := texts.Get(send)
		_, third := texts.Get(send)
		t.Log(calls, "calls:", first, "|", second, "|", third)
		if calls != 5 || !errors.Is(third, circuitbreaker.ErrOpen) {
			t.Errorf("%d calls, %v", calls, third)
		}
	})
}

func TestSender(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var calls atomic.Int64
		s := NewSender(func(context.Context) error { calls.Add(1); return errDown })
		var wg sync.WaitGroup
		for range 312 {
			wg.Go(func() {
				if err := s.Send(t.Context()); !errors.Is(err, errDown) {
					t.Errorf("got %v", err)
				}
			})
		}
		wg.Wait()
		t.Log(calls.Load(), "requests for 312 texts")
		if calls.Load() != 322 {
			t.Errorf("got %d", calls.Load())
		}
	})
}
