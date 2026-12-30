package telemetry

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/slogtest"
	"testing/synctest"
	"time"
)

// milliseconds writes every duration as a number of milliseconds.
func milliseconds(_ []string, a slog.Attr) slog.Attr {
	if a.Value.Kind() != slog.KindDuration {
		return a
	}
	ms := float64(a.Value.Duration()) / float64(time.Millisecond)
	return slog.Float64(a.Key+"_ms", ms)
}

func Example_milliseconds() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			return milliseconds(groups, noTime(groups, a))
		},
	}))
	logger.Info("request", "duration", 4210*time.Microsecond)
	// Output:
	// {"level":"INFO","msg":"request","duration_ms":4.21}
}

// forgetful is the handler of the exercise. It has no WithAttrs.
type forgetful struct{ slog.Handler }

func (h forgetful) Handle(ctx context.Context, r slog.Record) error {
	if id, ok := ctx.Value(requestIDKey{}).(string); ok {
		r = r.Clone()
		r.AddAttrs(slog.String("request_id", id))
	}
	return h.Handler.Handle(ctx, r)
}

func TestForgetful(t *testing.T) {
	ctx := ContextWithRequestID(t.Context(), "7KQ2")
	for _, test := range []struct {
		wrap func(slog.Handler) slog.Handler
		want bool
	}{
		{func(h slog.Handler) slog.Handler { return forgetful{h} }, false},
		{WithRequestID, true},
	} {
		var out bytes.Buffer
		slog.New(test.wrap(jsonTo(&out))).With("program", "x").InfoContext(ctx, "hello")
		if got := strings.Contains(out.String(), "7KQ2"); got != test.want {
			t.Errorf("request ID after With: %t, want %t", got, test.want)
		}
	}
}

func TestWithRequestIDIsAHandler(t *testing.T) {
	var out bytes.Buffer
	slogtest.Run(t, func(*testing.T) slog.Handler {
		out.Reset()
		return WithRequestID(slog.NewJSONHandler(&out, nil))
	}, func(t *testing.T) map[string]any {
		var line map[string]any
		if err := json.Unmarshal(out.Bytes(), &line); err != nil {
			t.Fatal(err)
		}
		return line
	})
}

type candidates []int

// LogValue implements [slog.LogValuer]. It runs only for a line that is
// written.
func (c candidates) LogValue() slog.Value {
	return slog.StringValue(strings.Trim(fmt.Sprint([]int(c)), "[]"))
}

func Example_lazy() {
	couriers := candidates{212, 217, 206}
	for _, level := range []slog.Level{slog.LevelInfo, slog.LevelDebug} {
		logger := slog.New(slog.NewTextHandler(os.Stdout,
			&slog.HandlerOptions{Level: level, ReplaceAttr: noTime}))
		logger.Debug("candidates", "couriers", couriers)
	}
	// Output:
	// level=DEBUG msg=candidates couriers="212 217 206"
}

// Keeper saves recordings, at most one in every pause.
type Keeper struct {
	pause time.Duration
	save  func() error

	mu   sync.Mutex
	next time.Time
}

// Save saves a recording unless one was saved a moment ago.
func (k *Keeper) Save() error {
	now := time.Now()
	k.mu.Lock()
	tooSoon := now.Before(k.next)
	if !tooSoon {
		k.next = now.Add(k.pause)
	}
	k.mu.Unlock()
	if tooSoon {
		return nil
	}
	return k.save()
}

func TestKeeper(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		saved := make(chan struct{}, 100)
		keeper := &Keeper{pause: time.Minute, save: func() error {
			saved <- struct{}{}
			return nil
		}}
		burst := func() {
			var requests sync.WaitGroup
			for range 50 {
				requests.Go(func() {
					if err := keeper.Save(); err != nil {
						t.Error(err)
					}
				})
			}
			requests.Wait()
		}
		burst()
		time.Sleep(59 * time.Second)
		burst()
		if n := len(saved); n != 1 {
			t.Errorf("saved %d times in the first minute, want 1", n)
		}
		time.Sleep(time.Second)
		burst()
		if n := len(saved); n != 2 {
			t.Errorf("saved %d times, want 2", n)
		}
	})
}
