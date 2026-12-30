// Package offerstest is the contract every offers.Repository keeps.
package offerstest

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/offers"
	"example.com/money/v2"
	"github.com/google/go-cmp/cmp"
)

// now is when the tests take place.
func now() time.Time { return time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC) }

// Run tests the repositories that newRepository makes. Each call must return
// an empty repository.
func Run(t *testing.T, newRepository func(*testing.T) offers.Repository) {
	for name, test := range map[string]func(*testing.T, offers.Repository){
		"orders":         testOrders,
		"offers":         testOffers,
		"accept":         testAccept,
		"one winner":     testOneWinner,
		"deliver":        testDeliver,
		"expired offers": testExpiry,
	} {
		t.Run(name, func(t *testing.T) { test(t, newRepository(t)) })
	}
}

func order(id int64) offers.Order {
	at := now()
	return offers.Order{
		ID: id, RestaurantID: 1644, Restaurant: "Quiet Table",
		Pickup: geo.Point{Lat: 52.0912, Lng: 5.1214}, Dropoff: geo.Point{Lat: 52.0975, Lng: 5.129},
		Food: money.New(3850, money.EUR), Tip: money.New(500, money.EUR),
		Status: offers.Ready, ReadyAt: at.Add(-2 * time.Minute),
		TrackingToken: fmt.Sprintf("token-%d", id),
	}
}

func add(t *testing.T, repo offers.Repository, orders ...offers.Order) {
	t.Helper()
	for _, o := range orders {
		if err := repo.Add(t.Context(), o); err != nil {
			t.Fatal(err)
		}
	}
}

// offer saves offers of an order to couriers, open for 45 seconds from at.
func offer(t *testing.T, repo offers.Repository, orderID int64, couriers ...int64) []offers.Offer {
	at := now()
	t.Helper()
	batch := make([]offers.Offer, len(couriers))
	for i, c := range couriers {
		batch[i] = offers.Offer{
			OrderID: orderID, CourierID: c, Meters: 100 + i, ExpiresAt: at.Add(45 * time.Second),
		}
	}
	saved, err := repo.SaveOffers(t.Context(), orderID, batch, at)
	if err != nil {
		t.Fatal(err)
	}
	return saved
}

func diff(t *testing.T, what string, want, got any) {
	t.Helper()
	if d := cmp.Diff(want, got,
		// Amounts have no exported fields for cmp to look at.
		cmp.Comparer(func(a, b money.Amount) bool { return a == b })); d != "" {
		t.Errorf("%s (-want +got):\n%s", what, d)
	}
}

func testOrders(t *testing.T, repo offers.Repository) {
	at := now()
	ctx := t.Context()
	older := order(2)
	older.ReadyAt = at.Add(-time.Hour)
	add(t, repo, order(1), older)

	got, err := repo.Order(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "Order", order(1), got)
	got, err = repo.OrderByToken(ctx, "token-2")
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "OrderByToken", older, got)

	if err := repo.Add(ctx, order(1)); !errors.Is(err, offers.ErrExists) {
		t.Errorf("Add twice = %v", err)
	}
	if _, err := repo.Order(ctx, 3); !errors.Is(err, offers.ErrNotFound) {
		t.Errorf("Order of nothing = %v", err)
	}
	if _, err := repo.OrderByToken(ctx, "guess"); !errors.Is(err, offers.ErrNotFound) {
		t.Errorf("OrderByToken of a guess = %v", err)
	}
	waiting, err := repo.Waiting(ctx, at)
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "Waiting, oldest first", []int64{2, 1}, waiting)
}

func testOffers(t *testing.T, repo offers.Repository) {
	at := now()
	ctx := t.Context()
	add(t, repo, order(1))
	saved := offer(t, repo, 1, 7, 8)

	open, err := repo.OpenOffers(ctx, 8, at)
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "OpenOffers", saved[1:], open)
	offered, err := repo.Offered(ctx, 1)
	if err != nil || len(offered) != 2 {
		t.Errorf("Offered = %v, %v", offered, err)
	}
	if waiting, err := repo.Waiting(ctx, at); err != nil || len(waiting) != 0 {
		t.Errorf("Waiting with open offers = %v, %v", waiting, err)
	}
	more := []offers.Offer{{OrderID: 1, CourierID: 9, ExpiresAt: at.Add(time.Minute)}}
	if _, err := repo.SaveOffers(ctx, 1, more, at); !errors.Is(err, offers.ErrAlreadyOffered) {
		t.Errorf("SaveOffers again = %v", err)
	}
	// Once they run out, the order is waiting again and takes new offers.
	later := at.Add(45 * time.Second)
	if waiting, err := repo.Waiting(ctx, later); err != nil || len(waiting) != 1 {
		t.Errorf("Waiting after expiry = %v, %v", waiting, err)
	}
	if _, err := repo.SaveOffers(ctx, 1, more, later); err != nil {
		t.Errorf("SaveOffers after expiry = %v", err)
	}
}

func testAccept(t *testing.T, repo offers.Repository) {
	at := now()
	ctx := t.Context()
	add(t, repo, order(1), order(2))
	first, second := offer(t, repo, 1, 7, 8), offer(t, repo, 2, 7)

	if _, err := repo.Accept(ctx, first[0].ID, 8, at); !errors.Is(err, offers.ErrNotFound) {
		t.Errorf("Accept of another's offer = %v", err)
	}
	got, err := repo.Accept(ctx, first[0].ID, 7, at)
	if err != nil {
		t.Fatal(err)
	}
	want := order(1)
	want.Status, want.CourierID, want.AssignedAt = offers.Assigned, 7, at
	diff(t, "Accept", want, got)

	// The same accept again, long after the offer's deadline.
	again, err := repo.Accept(ctx, first[0].ID, 7, at.Add(time.Hour))
	if err != nil {
		t.Fatalf("Accept twice = %v", err)
	}
	diff(t, "Accept twice", want, again)

	if _, err := repo.Accept(ctx, first[1].ID, 8, at); !errors.Is(err, offers.ErrTaken) {
		t.Errorf("Accept of a taken order = %v", err)
	}
	if _, err := repo.Accept(ctx, second[0].ID, 7, at); !errors.Is(err, offers.ErrBusy) {
		t.Errorf("Accept while carrying = %v", err)
	}
	// The failed attempt must leave the offer as it was.
	if open, err := repo.OpenOffers(ctx, 7, at); err != nil || len(open) != 1 {
		t.Errorf("OpenOffers after ErrBusy = %v, %v", open, err)
	}
	carrying, err := repo.Carrying(ctx)
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "Carrying", []int64{7}, carrying)
}

func testOneWinner(t *testing.T, repo offers.Repository) {
	at := now()
	add(t, repo, order(1))
	saved := offer(t, repo, 1, 1, 2, 3, 4, 5, 6, 7, 8)
	results := make([]error, len(saved))
	var wg sync.WaitGroup
	// Open the connections first. On a new pool the first courier is done
	// before the others have dialed, and no two of them meet.
	for range saved {
		wg.Go(func() {
			if _, err := repo.Order(context.Background(), 1); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	for i, o := range saved {
		wg.Go(func() {
			_, results[i] = repo.Accept(context.Background(), o.ID, o.CourierID, at)
		})
	}
	wg.Wait()

	var won int
	for _, err := range results {
		switch {
		case err == nil:
			won++
		case !errors.Is(err, offers.ErrTaken):
			t.Errorf("loser got %v, want ErrTaken", err)
		}
	}
	if won != 1 {
		t.Errorf("%d couriers won", won)
	}
}

func testExpiry(t *testing.T, repo offers.Repository) {
	ctx := t.Context()
	add(t, repo, order(1))
	saved := offer(t, repo, 1, 7, 8)
	deadline := saved[0].ExpiresAt

	if _, err := repo.Accept(ctx, saved[0].ID, 7, deadline); !errors.Is(err, offers.ErrExpired) {
		t.Errorf("Accept at the deadline = %v", err)
	}
	if n, err := repo.Expire(ctx, deadline.Add(-time.Second)); err != nil || n != 0 {
		t.Errorf("Expire early = %d, %v", n, err)
	}
	if n, err := repo.Expire(ctx, deadline); err != nil || n != 2 {
		t.Errorf("Expire = %d, %v", n, err)
	}
	if n, err := repo.Expire(ctx, deadline); err != nil || n != 0 {
		t.Errorf("Expire twice = %d, %v", n, err)
	}
}

func testDeliver(t *testing.T, repo offers.Repository) {
	at := now()
	ctx := t.Context()
	add(t, repo, order(1))
	saved := offer(t, repo, 1, 7)
	if _, err := repo.Deliver(ctx, 1, 7, 900, at); !errors.Is(err, offers.ErrNotAssigned) {
		t.Errorf("Deliver of a ready order = %v", err)
	}
	if _, err := repo.Accept(ctx, saved[0].ID, 7, at); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Deliver(ctx, 1, 8, 900, at); !errors.Is(err, offers.ErrNotAssigned) {
		t.Errorf("Deliver by a stranger = %v", err)
	}
	done := at.Add(20 * time.Minute)
	got, err := repo.Deliver(ctx, 1, 7, 900, done)
	if err != nil || got.Status != offers.Delivered || !got.DeliveredAt.Equal(done) {
		t.Fatalf("Deliver = %+v, %v", got, err)
	}
	// Said twice: the same answer, and still one leg.
	again, err := repo.Deliver(ctx, 1, 7, 900, done.Add(time.Minute))
	if err != nil {
		t.Fatalf("Deliver twice = %v", err)
	}
	diff(t, "Deliver twice", got, again)
	if _, err := repo.Deliver(ctx, 1, 8, 900, done); !errors.Is(err, offers.ErrNotAssigned) {
		t.Errorf("Deliver of another's delivered order = %v", err)
	}

	legs, err := repo.Legs(ctx, done, done.Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	diff(t, "Legs", []offers.Leg{
		{OrderID: 1, CourierID: 7, Meters: 900, Tip: money.New(500, money.EUR)},
	}, legs)
	// The interval does not include its end.
	if legs, err := repo.Legs(ctx, at, done); err != nil || len(legs) != 0 {
		t.Errorf("Legs before delivery = %v, %v", legs, err)
	}
}
