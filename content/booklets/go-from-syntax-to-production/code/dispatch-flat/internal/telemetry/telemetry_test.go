package telemetry

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

// A collector that is away must not cost the other signal its chance, and is
// no reason for the program to fail.
func TestShutdownGivesEachProviderItsOwnTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var logged bytes.Buffer
		var flushed bool
		tel := &Telemetry{Logger: slog.New(slog.NewTextHandler(&logged, nil))}
		tel.shutdown = []func(context.Context) error{
			func(ctx context.Context) error { <-ctx.Done(); return ctx.Err() },
			func(ctx context.Context) error {
				time.Sleep(time.Second)
				flushed = ctx.Err() == nil
				return errors.New("no collector")
			},
		}
		start := time.Now()
		tel.Shutdown(t.Context())

		if took := time.Since(start); took != flushTimeout || !flushed {
			t.Errorf("took %v, second provider in time: %t", took, flushed)
		}
		if n := strings.Count(logged.String(), "flush telemetry"); n != 2 {
			t.Errorf("%d failures logged: %s", n, &logged)
		}
	})
}
