package late_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"example.com/lessons/testing/late"
	"example.com/lessons/testing/late/latetest"
	"github.com/google/go-cmp/cmp"
)

// fakeQueue is a Queue that never changes.
type fakeQueue []late.Order

func (q fakeQueue) Waiting(context.Context) ([]late.Order, error) { return q, nil }

// fakePhone is a Pager that keeps the texts, or fails with err.
type fakePhone struct {
	texts []string
	err   error
}

func (p *fakePhone) Page(_ context.Context, text string) error {
	if p.err != nil {
		return p.err
	}
	p.texts = append(p.texts, text)
	return nil
}

// fakeLog is a Log in a map.
type fakeLog map[int64]time.Time

func (m fakeLog) Last(_ context.Context, orderID int64) (time.Time, error) {
	at, ok := m[orderID]
	if !ok {
		return time.Time{}, fmt.Errorf("order %d: %w", orderID, late.ErrNever)
	}
	return at, nil
}

func (m fakeLog) Record(_ context.Context, orderID int64, at time.Time) error {
	m[orderID] = at
	return nil
}

// soup was ready at 18:31 on a Friday.
var soup = late.Order{
	ID: 1032018, Restaurant: "Quiet Table",
	ReadyAt: time.Date(2026, 11, 27, 18, 31, 0, 0, time.UTC),
}

func TestOnePageEveryQuarterOfAnHour(t *testing.T) {
	now := soup.ReadyAt
	phone := &fakePhone{}
	w := late.Watch{
		Queue: fakeQueue{soup}, Log: fakeLog{}, Pager: phone,
		Now: func() time.Time { return now },
	}
	for range 30 { // half an hour, one round a minute
		now = now.Add(time.Minute)
		if err := w.Check(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{
		"Order 1032018, Quiet Table: ready for 10 min",
		"Order 1032018, Quiet Table: ready for 25 min",
	}
	if diff := cmp.Diff(want, phone.texts); diff != "" {
		t.Errorf("texts (-want +got):\n%s", diff)
	}
}

func TestFailedPageIsTriedAgain(t *testing.T) {
	phone := &fakePhone{err: errors.New("no signal")}
	w := late.Watch{
		Queue: fakeQueue{soup}, Log: fakeLog{}, Pager: phone,
		Now: func() time.Time { return soup.ReadyAt.Add(10 * time.Minute) },
	}
	if err := w.Check(t.Context()); !errors.Is(err, phone.err) {
		t.Errorf("Check without a signal = %v", err)
	}
	phone.err = nil
	if err := w.Check(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(phone.texts) != 1 {
		t.Errorf("texts after the signal came back: %q", phone.texts)
	}
}

func TestFakeLog(t *testing.T) {
	latetest.RunLog(t, func(*testing.T) late.Log { return fakeLog{} })
}
