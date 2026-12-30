//go:build broken

package first

import (
	"testing"
	"testing/synctest"
	"time"
)

const order = 1028614

func TestOfferCloses(t *testing.T) {
	desk := NewDesk(time.Second) // 45 seconds in production
	desk.Offer(order, "Aya", "Joost")

	time.Sleep(500 * time.Millisecond)
	if !desk.IsOpen(order) {
		t.Error("closed after half a second")
	}
	time.Sleep(1500 * time.Millisecond)
	if desk.IsOpen(order) {
		t.Error("still open after two seconds")
	}
}

func TestSecondRound(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk(45 * time.Second)
		desk.Offer(order, "Aya", "Joost")
		time.Sleep(35 * time.Second)
		desk.Decline(order, "Aya")
		desk.Decline(order, "Joost")

		desk.Offer(order, "Lotte")
		for second := range 45 {
			if !desk.IsOpen(order) {
				t.Fatalf("Lotte's offer closed after %d seconds", second)
			}
			synctest.Sleep(time.Second)
		}
	})
}

// TestSameMoment looks at the desk in the very moment that the offer closes.
func TestSameMoment(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk(45 * time.Second)
		desk.Offer(order, "Aya")
		time.Sleep(45 * time.Second)
		if desk.IsOpen(order) {
			t.Error("still open after 45 seconds")
		}
	})
}
