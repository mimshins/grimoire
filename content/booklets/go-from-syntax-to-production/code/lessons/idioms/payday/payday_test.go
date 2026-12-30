package payday

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"example.com/lessons/idioms/bank"
)

type fakeBank struct {
	fail map[string]bool // keys that fail, or "all"
	err  error           // what a failure looks like
	paid []string
	seen int
}

func (f *fakeBank) Pay(_ context.Context, p bank.Payment) error {
	f.seen++
	if f.fail["all"] || f.fail[p.Key] {
		return f.err
	}
	f.paid = append(f.paid, p.Key)
	return nil
}

type fakePayouts struct {
	unsent int
	err    error
	marked []string
}

func (f *fakePayouts) Unsent(_ context.Context, week string) ([]bank.Payment, error) {
	payments := make([]bank.Payment, f.unsent)
	for i := range payments {
		payments[i].Key = fmt.Sprintf("payout-%d-%s", 200+i, week)
	}
	return payments, f.err
}

func (f *fakePayouts) MarkSent(_ context.Context, key string) error {
	f.marked = append(f.marked, key)
	return nil
}

var (
	refused = &bank.StatusError{Code: 422}
	closed  = &bank.StatusError{Code: 503}
)

func TestSend(t *testing.T) {
	b := &fakeBank{fail: map[string]bool{"payout-201-w": true}, err: refused}
	p := &fakePayouts{unsent: 8}
	sent, err := New(b, p).Send(t.Context(), "w")
	if sent != 7 || len(p.marked) != 7 || err == nil || errors.Is(err, ErrStopped) {
		t.Errorf("sent %d, %v", sent, err)
	}
}

// Five refused accounts in a row say nothing about the sixth.
func TestSendPastRefusals(t *testing.T) {
	b := &fakeBank{fail: map[string]bool{}, err: refused}
	for i := range 5 {
		b.fail[fmt.Sprintf("payout-%d-w", 200+i)] = true
	}
	sent, err := New(b, &fakePayouts{unsent: 312}).Send(t.Context(), "w")
	if sent != 307 || errors.Is(err, ErrStopped) {
		t.Errorf("sent %d, %v", sent, err)
	}
}

func TestSendStopsWhenTheBankIsDown(t *testing.T) {
	b := &fakeBank{fail: map[string]bool{"all": true}, err: closed}
	sent, err := New(b, &fakePayouts{unsent: 312}).Send(t.Context(), "w")
	if sent != 0 || !errors.Is(err, ErrStopped) || b.seen != giveUpAfter {
		t.Errorf("sent %d after %d, %v", sent, b.seen, err)
	}
}

type brokenPayouts struct{ fakePayouts }

func (*brokenPayouts) MarkSent(context.Context, string) error {
	return errors.New("no database")
}

// If we can't write down what we sent, we stop after the first payment.
func TestSendStopsWithoutADatabase(t *testing.T) {
	b := &fakeBank{}
	sent, err := New(b, &brokenPayouts{fakePayouts{unsent: 312}}).Send(t.Context(), "w")
	if sent != 1 || b.seen != 1 || err == nil || errors.Is(err, ErrStopped) {
		t.Errorf("sent %d after %d, %v", sent, b.seen, err)
	}
}

func TestSendStopsWhenCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	b := &fakeBank{}
	sent, err := New(b, &fakePayouts{unsent: 312}).Send(ctx, "w")
	if sent != 0 || b.seen != 0 || !errors.Is(err, context.Canceled) {
		t.Errorf("sent %d after %d, %v", sent, b.seen, err)
	}
}

func TestSendReleasesTheWeek(t *testing.T) {
	broken := errors.New("no database")
	d := New(&fakeBank{}, &fakePayouts{err: broken})
	for range 2 {
		if _, err := d.Send(t.Context(), "w"); !errors.Is(err, broken) {
			t.Errorf("got %v", err)
		}
	}
	release, err := d.claim("w")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.Send(t.Context(), "w"); !errors.Is(err, ErrBusy) {
		t.Errorf("got %v", err)
	}
	release()
}
