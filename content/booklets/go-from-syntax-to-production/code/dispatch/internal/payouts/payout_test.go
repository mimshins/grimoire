package payouts_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/payouts/memory"
	"example.com/money/v2"
	"github.com/google/go-cmp/cmp"
)

func eur(minor int64) money.Amount { return money.New(minor, money.EUR) }

func TestComputeSharesATipByDistance(t *testing.T) {
	got, err := payouts.Compute([]payouts.Leg{
		{OrderID: 2, CourierID: 8, Meters: 2000, Tip: eur(100)},
		{OrderID: 1, CourierID: 7, Meters: 2000, Tip: eur(500)},
		{OrderID: 2, CourierID: 7, Meters: 1000, Tip: eur(100)},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []payouts.Payout{
		{CourierID: 7, Deliveries: 2, Fees: eur(880), Tips: eur(534), Total: eur(1414),
			Lines: []payouts.Line{
				{OrderID: 1, Fee: eur(470), Tip: eur(500)},
				{OrderID: 2, Fee: eur(410), Tip: eur(34)},
			}},
		{CourierID: 8, Deliveries: 1, Fees: eur(470), Tips: eur(66), Total: eur(536),
			Lines: []payouts.Line{{OrderID: 2, Fee: eur(470), Tip: eur(66)}}},
	}
	if diff := cmp.Diff(want, got,
		cmp.Comparer(func(a, b money.Amount) bool { return a == b })); diff != "" {
		t.Errorf("Compute (-want +got):\n%s", diff)
	}
}

func TestPreviousWeek(t *testing.T) {
	for now, want := range map[string]string{
		"2027-01-12T18:40:00Z": "2027-01-04",
		"2027-01-11T00:00:00Z": "2027-01-04", // Monday: last week just ended
		"2027-01-17T23:59:59Z": "2027-01-04", // Sunday: this week has not
		"2027-01-18T00:00:00Z": "2027-01-11",
	} {
		at, err := time.Parse(time.RFC3339, now)
		if err != nil {
			t.Fatal(err)
		}
		if got := payouts.PreviousWeek(at).String(); got != want {
			t.Errorf("PreviousWeek(%s) = %s, want %s", now, got, want)
		}
	}
	if _, err := payouts.ParseWeek("2027-01-12"); !errors.Is(err, payouts.ErrInvalidWeek) {
		t.Errorf("a Tuesday as a week = %v", err)
	}
}

type legs []payouts.Leg

func (l legs) Delivered(context.Context, time.Time, time.Time) ([]payouts.Leg, error) { return l, nil }

func TestPayWaitsForTheWeekToEnd(t *testing.T) {
	week, err := payouts.ParseWeek("2027-01-11")
	if err != nil {
		t.Fatal(err)
	}
	now := week.End().Add(-time.Second)
	service, err := payouts.New(payouts.Deps{
		Repository: memory.New(),
		Legs:       legs{{OrderID: 1048211, CourierID: 212, Meters: 870, Tip: eur(500)}},
		Now:        func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	preview, err := service.Pay(ctx, week, true)
	if err != nil || len(preview.Payouts) != 1 || preview.Payouts[0].Tips != eur(500) {
		t.Fatalf("dry run = %+v, %v", preview, err)
	}
	if paid, err := service.List(ctx, week); err != nil || len(paid) != 0 {
		t.Errorf("after a dry run: %v, %v", paid, err)
	}
	if _, err := service.Pay(ctx, week, false); !errors.Is(err, payouts.ErrWeekOpen) {
		t.Errorf("Pay of an open week = %v", err)
	}
	now = week.End()
	for _, created := range []int{1, 0} {
		run, err := service.Pay(ctx, week, false)
		if err != nil || run.Created != created || len(run.Payouts) != 1 {
			t.Errorf("Pay = %+v, %v; want %d created", run, err, created)
		}
	}
}
