package httpapi_test

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/offers/httpapi"
	"example.com/dispatch/internal/offers/memory"
	"example.com/dispatch/internal/platform/httpx"
)

// impatient refuses a context that has ended, as a database does.
type impatient struct{ offers.Repository }

func (i impatient) Order(ctx context.Context, id int64) (offers.Order, error) {
	if err := ctx.Err(); err != nil {
		return offers.Order{}, err
	}
	return i.Repository.Order(ctx, id)
}

type nobody struct{ offers.Fleet }

func TestDeliveryIsRecordedAfterTheCourierHangsUp(t *testing.T) {
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	repo := memory.New()
	service, err := offers.New(offers.Deps{
		Repository: impatient{repo}, Fleet: nobody{}, Couriers: 1, TTL: time.Minute,
		Now: func() time.Time { return now }, NewToken: func() string { return "token" },
	})
	if err != nil {
		t.Fatal(err)
	}
	order := offers.Order{ID: 1, Status: offers.Ready, ReadyAt: now, TrackingToken: "token"}
	if err := repo.Add(t.Context(), order); err != nil {
		t.Fatal(err)
	}
	saved, err := repo.SaveOffers(t.Context(), 1,
		[]offers.Offer{{OrderID: 1, CourierID: 7, ExpiresAt: now.Add(time.Minute)}}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Accept(t.Context(), saved[0].ID, 7, now); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	httpapi.Register(httpx.Router{
		Mux: mux, Logger: slog.New(slog.DiscardHandler), Timeout: time.Second,
		Auth: func(context.Context, string) (httpx.Caller, error) {
			return httpx.Caller{CourierID: 7}, nil
		},
	}, service, "http://dispatch.test")

	gone, cancel := context.WithCancel(t.Context())
	cancel()
	r := httptest.NewRequestWithContext(gone, http.MethodPost, "/orders/1/delivered", nil)
	r.Header.Set("Authorization", "Bearer x")
	mux.ServeHTTP(httptest.NewRecorder(), r)

	got, err := repo.Order(t.Context(), 1)
	if err != nil || got.Status != offers.Delivered {
		t.Errorf("order after the hang-up = %v, %v", got.Status, err)
	}
}
