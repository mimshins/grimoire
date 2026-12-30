package patterns

import (
	"context"
	"testing"
	"testing/synctest"
	"time"
)

// phone answers yes or no after a while. A courier without one never answers.
type phone struct {
	after time.Duration
	yes   bool
}

func askPhones(phones map[string]phone) Ask {
	return func(ctx context.Context, courier string) bool {
		p, ok := phones[courier]
		if !ok {
			<-ctx.Done()
			return false
		}
		select {
		case <-time.After(p.after):
			return p.yes
		case <-ctx.Done():
			return false
		}
	}
}

func TestOffer(t *testing.T) {
	const s = time.Second
	tests := map[string]struct {
		phones map[string]phone
		leave  time.Duration // when the caller gives up, if ever
		want   string
		ok     bool
		took   time.Duration
	}{
		"first of three": {
			phones: map[string]phone{
				"Aya": {6 * s, true}, "Joost": {5 * s, true}, "Wim": {4 * s, true},
			},
			want: "Wim", ok: true, took: 4 * s,
		},
		"a no comes first": {
			phones: map[string]phone{"Aya": {s, false}, "Wim": {4 * s, true}},
			want:   "Wim", ok: true, took: 4 * s,
		},
		"all say no": {
			phones: map[string]phone{
				"Aya": {s, false}, "Joost": {2 * s, false}, "Wim": {3 * s, false},
			},
			took: 3 * s,
		},
		"nobody answers":    {took: 30 * s},
		"the caller leaves": {leave: 7 * s, took: 7 * s},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				if tt.leave > 0 {
					time.AfterFunc(tt.leave, cancel)
				}
				start := time.Now()
				got, ok := Offer(ctx, []string{"Aya", "Joost", "Wim"}, askPhones(tt.phones))
				if got != tt.want || ok != tt.ok {
					t.Errorf("Offer = %q, %t, want %q, %t", got, ok, tt.want, tt.ok)
				}
				if took := time.Since(start); took != tt.took {
					t.Errorf("Offer took %v, want %v", took, tt.took)
				}
			})
		})
	}
}
