package texts

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"testing/synctest"
	"time"
)

func TestSend(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		var at []time.Duration
		s := NewSender(func(context.Context, string, string) error {
			at = append(at, time.Since(start).Round(time.Millisecond))
			return nil
		})
		for range 9 {
			if err := s.Send(t.Context(), "", "Wim is around the corner"); err != nil {
				t.Fatal(err)
			}
		}
		want := "[0s 0s 0s 0s 0s 100ms 200ms 300ms 400ms]"
		if got := fmt.Sprint(at); got != want {
			t.Errorf("sent at %s, want %s", got, want)
		}
	})
}

func TestNoTimeLeft(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := NewSender(func(context.Context, string, string) error { return nil })
		for range 5 {
			if err := s.Send(t.Context(), "", ""); err != nil {
				t.Fatal(err)
			}
		}
		ctx, cancel := context.WithTimeout(t.Context(), 30*time.Millisecond)
		defer cancel()
		start := time.Now()
		err := s.Send(ctx, "", "")
		t.Log(err)
		if err == nil || time.Since(start) != 0 {
			t.Errorf("got %v after %v", err, time.Since(start))
		}
		if errors.Is(err, context.DeadlineExceeded) {
			t.Error("the error now wraps DeadlineExceeded, update the chapter")
		}
	})
}
