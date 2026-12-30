package offers_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/offers/memory"
	"example.com/money/v2"
)

type fleet []offers.Courier

func (f fleet) Located(context.Context, time.Time) ([]offers.Courier, error) {
	return append([]offers.Courier(nil), f...), nil
}

func courier(id int64, lat float64) offers.Courier {
	return offers.Courier{ID: id, At: geo.Point{Lat: lat, Lng: 5.12}}
}

func TestSendPicksTheNearestFreeCouriers(t *testing.T) {
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	service, err := offers.New(offers.Deps{
		Repository: memory.New(),
		Fleet:      fleet{courier(1, 52.20), courier(2, 52.091), courier(3, 52.10), courier(4, 52.15)},
		Now:        func() time.Time { return now },
		NewToken:   func() string { return "token" },
		Couriers:   2,
		TTL:        45 * time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	order := offers.Order{
		ID: 1048211, Restaurant: "Quiet Table",
		Pickup: geo.Point{Lat: 52.0912, Lng: 5.12}, Dropoff: geo.Point{Lat: 52.0975, Lng: 5.129},
		Food: money.New(3850, money.EUR), Tip: money.New(500, money.EUR),
	}
	if _, err := service.Add(ctx, order); err != nil {
		t.Fatal(err)
	}

	check := func(sent []offers.Offer, err error, want ...int64) {
		t.Helper()
		if err != nil || len(sent) != len(want) {
			t.Fatalf("Send = %v, %v; want couriers %v", sent, err, want)
		}
		for i, o := range sent {
			if o.CourierID != want[i] {
				t.Errorf("offer %d went to %d, want %d", i, o.CourierID, want[i])
			}
		}
	}
	preview, err := service.Send(ctx, order.ID, true)
	check(preview, err, 2, 3)
	first, err := service.Send(ctx, order.ID, false)
	check(first, err, 2, 3)
	if _, err := service.Send(ctx, order.ID, false); !errors.Is(err, offers.ErrAlreadyOffered) {
		// Couriers 4 and 1 are left, but the first offers are still open.
		t.Errorf("Send with open offers = %v", err)
	}
	// Nobody answers: the next round goes to the next two.
	now = now.Add(time.Minute)
	sent, err := service.SendWaiting(ctx)
	if err != nil || sent != 2 {
		t.Fatalf("SendWaiting = %d, %v", sent, err)
	}
	open, err := service.OpenOffers(ctx, 4)
	if err != nil || len(open) != 1 {
		t.Errorf("courier 4 has %v, %v", open, err)
	}
}

func TestAddRejectsMixedCurrencies(t *testing.T) {
	service, err := offers.New(offers.Deps{
		Repository: memory.New(), Fleet: fleet{}, Now: time.Now,
		NewToken: func() string { return "token" }, Couriers: 1, TTL: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Add(t.Context(), offers.Order{
		ID: 1, Restaurant: "Quiet Table",
		Food: money.New(1, money.EUR), Tip: money.New(1, money.USD),
	})
	if !errors.Is(err, offers.ErrInvalid) {
		t.Errorf("Add = %v, want ErrInvalid", err)
	}
}
