// Package payoutstest is the contract every payouts.Repository keeps.
package payoutstest

import (
	"context"
	"sync"
	"testing"

	"example.com/dispatch/internal/payouts"
	"example.com/money/v2"
	"github.com/google/go-cmp/cmp"
)

// Run tests the repositories that newRepository makes. Each call must return
// an empty repository.
func Run(t *testing.T, newRepository func(*testing.T) payouts.Repository) {
	week, err := payouts.ParseWeek("2027-01-04")
	if err != nil {
		t.Fatal(err)
	}
	other := payouts.PreviousWeek(week.Start())
	now := week.End()
	eur := func(minor int64) money.Amount { return money.New(minor, money.EUR) }
	payout := func(courier, tips int64) payouts.Payout {
		return payouts.Payout{
			CourierID: courier, Deliveries: 1,
			Fees: eur(400), Tips: eur(tips), Total: eur(400 + tips),
			Lines: []payouts.Line{{OrderID: courier, Fee: eur(400), Tip: eur(tips)}},
		}
	}
	stored := func(courier, tips int64) payouts.Payout {
		p := payout(courier, tips)
		p.Lines = nil
		return p
	}
	compareMoney := cmp.Comparer(func(a, b money.Amount) bool { return a == b })
	check := func(t *testing.T, repo payouts.Repository, w payouts.Week, want ...payouts.Payout) {
		t.Helper()
		got, err := repo.List(t.Context(), w)
		if err != nil {
			t.Fatal(err)
		}
		if diff := cmp.Diff(want, got, compareMoney); diff != "" && len(want)+len(got) > 0 {
			t.Errorf("List %s (-want +got):\n%s", w, diff)
		}
	}

	t.Run("nobody is paid twice", func(t *testing.T) {
		repo, ctx := newRepository(t), t.Context()
		first := []payouts.Payout{payout(213, 100), payout(212, 500)}
		if n, err := repo.Save(ctx, week, first, now); err != nil || n != 2 {
			t.Fatalf("Save = %d, %v", n, err)
		}
		again := []payouts.Payout{payout(212, 999), payout(214, 50)}
		if n, err := repo.Save(ctx, week, again, now); err != nil || n != 1 {
			t.Fatalf("Save again = %d, %v", n, err)
		}
		check(t, repo, week, stored(212, 500), stored(213, 100), stored(214, 50))
		check(t, repo, other)
		if n, err := repo.Save(ctx, other, first, now); err != nil || n != 2 {
			t.Errorf("Save of another week = %d, %v", n, err)
		}
		if n, err := repo.Save(ctx, week, nil, now); err != nil || n != 0 {
			t.Errorf("Save of nothing = %d, %v", n, err)
		}
	})

	t.Run("concurrent runs", func(t *testing.T) {
		repo := newRepository(t)
		created := make([]int, 4)
		var wg sync.WaitGroup
		for i := range created {
			wg.Go(func() {
				n, err := repo.Save(context.Background(), week,
					[]payouts.Payout{payout(212, 500), payout(213, 100)}, now)
				if err != nil {
					t.Error(err)
				}
				created[i] = n
			})
		}
		wg.Wait()
		if total := created[0] + created[1] + created[2] + created[3]; total != 2 {
			t.Errorf("created %v, want 2 in all", created)
		}
		check(t, repo, week, stored(212, 500), stored(213, 100))
	})
}
