package fuzzing

import (
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

const order = 1028614

func TestOfferCloses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk()
		desk.Offer(order, "Aya", "Joost")

		synctest.Sleep(answerTime - time.Nanosecond)
		if !desk.IsOpen(order) {
			t.Error("closed too early")
		}
		synctest.Sleep(time.Nanosecond)
		if desk.IsOpen(order) {
			t.Error("still open after 45 seconds")
		}
	})
}

func TestSecondRound(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		desk := NewDesk()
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
		if err := desk.Accept(order, "Lotte"); !errors.Is(err, ErrClosed) {
			t.Errorf("Accept after 45 seconds = %v", err)
		}
	})
}

func TestAccept(t *testing.T) {
	desk := NewDesk()
	desk.Offer(order, "Aya", "Joost")
	desk.Decline(order, "Aya")
	if err := desk.Accept(order, "Aya"); !errors.Is(err, ErrClosed) {
		t.Errorf("Aya declined, and Accept = %v", err)
	}
	if err := desk.Accept(order, "Joost"); err != nil {
		t.Error(err)
	}
	if err := desk.Accept(order, "Joost"); !errors.Is(err, ErrClosed) {
		t.Errorf("a second Accept = %v", err)
	}
}
