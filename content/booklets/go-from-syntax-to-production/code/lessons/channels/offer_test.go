package channels

import (
	"fmt"
	"testing"
	"testing/synctest"
	"time"
)

var couriers = []string{"Aya", "Joost", "Wim"}

// phone answers yes or no after a while. A courier without one never answers.
type phone struct {
	after time.Duration
	yes   bool
}

func askPhones(phones map[string]phone) Ask {
	replies := map[string]chan bool{}
	for name, p := range phones {
		reply := make(chan bool, 1)
		replies[name] = reply
		time.AfterFunc(p.after, func() { reply <- p.yes })
	}
	return FromReplies(replies)
}

func TestOffer(t *testing.T) {
	const s = time.Second
	tests := map[string]struct {
		phones map[string]phone
		want   string
		ok     bool
		took   time.Duration
	}{
		"first of three": {
			map[string]phone{
				"Aya": {6 * s, true}, "Joost": {5 * s, true}, "Wim": {4 * s, true},
			},
			"Wim", true, 4 * s,
		},
		"a no comes first": {
			map[string]phone{"Aya": {s, false}, "Wim": {4 * s, true}},
			"Wim", true, 4 * time.Second,
		},
		"all say no": {
			map[string]phone{
				"Aya": {s, false}, "Joost": {2 * s, false}, "Wim": {3 * s, false},
			},
			"", false, 3 * time.Second,
		},
		"nobody answers": {nil, "", false, 30 * time.Second},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				got, ok := Offer(couriers, 30*time.Second, askPhones(tt.phones))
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

func ExampleOffer() {
	replies := map[string]chan bool{
		"Aya": make(chan bool, 1),
		"Wim": make(chan bool, 1),
	}
	replies["Aya"] <- false
	replies["Wim"] <- true

	fmt.Println(Offer(couriers, 30*time.Second, FromReplies(replies)))
	// Output: Wim true
}
