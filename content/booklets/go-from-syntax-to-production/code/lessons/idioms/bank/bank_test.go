package bank

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"example.com/lessons/idioms/fakebank"
)

func ExampleNew() {
	client, err := New(Config{BaseURL: LiveURL})
	fmt.Println(client, err)

	client, err = New(Config{BaseURL: LiveURL, Token: "t", Tries: 0})
	fmt.Println(client.cfg.Tries, client.cfg.Timeout, err)
	// Output:
	// <nil> bank: BaseURL and Token are required
	// 3 3s <nil>
}

var wim = Payment{Key: "payout-212-2026-12-28", To: "courier 212", Amount: "171.36 EUR"}

func ExampleClient_Pay() {
	bank := &fakebank.Bank{LoseAnswers: 2}
	server := httptest.NewServer(bank)
	defer server.Close()
	client, err := New(Config{BaseURL: server.URL, Token: "t"})
	if err != nil {
		panic(err)
	}
	err = client.Pay(context.Background(), wim)
	fmt.Println(bank.Requests(), "requests, booked:", bank.Booked(), err)

	wim := wim
	wim.Amount = "180.00 EUR"
	fmt.Println(client.Pay(context.Background(), wim))
	// Output:
	// 3 requests, booked: [171.36 EUR to courier 212] <nil>
	// pay payout-212-2026-12-28, try 1: bank says 422 Unprocessable Entity
}

func client(t *testing.T, h http.Handler, cfg Config) *Client {
	t.Helper()
	server := httptest.NewTestServer(t, h)
	cfg.BaseURL, cfg.Token, cfg.Transport = "http://bank", "t", server.Client().Transport
	c, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestPayGivesUp(t *testing.T) {
	for _, tt := range []struct{ status, requests int }{
		{http.StatusServiceUnavailable, 3},
		{http.StatusTooManyRequests, 3},
		{http.StatusBadRequest, 1},
		{http.StatusInternalServerError, 1},
	} {
		t.Run(http.StatusText(tt.status), func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				bank := &fakebank.Bank{Status: tt.status}
				err := client(t, bank, Config{}).Pay(t.Context(), wim)
				status, ok := errors.AsType[*StatusError](err)
				if !ok || status.Code != tt.status || bank.Requests() != tt.requests {
					t.Errorf("%d requests, %v, want %d", bank.Requests(), err, tt.requests)
				}
			})
		})
	}
}

// A caller has five seconds, and the bank needs two for each 503. After two
// tries a third would be cut off in the middle, so Pay says why and stops.
func TestPayKeepsTheDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slow := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			time.Sleep(2 * time.Second)
			w.WriteHeader(http.StatusServiceUnavailable)
		})
		c := client(t, slow, Config{})
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		start := time.Now()
		err := c.Pay(ctx, wim)
		t.Log(time.Since(start), err)
		if time.Since(start) >= 5*time.Second || !strings.Contains(err.Error(), "bank says 503") ||
			!strings.Contains(err.Error(), "try 2") {
			t.Errorf("after %v: %v", time.Since(start), err)
		}
	})
}

// The bank needs longer than our timeout. The second request arrives while the
// first is still being worked on, and gets a 409. The third finds it done.
func TestPayRetriesAfterAConflict(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var requests, booked atomic.Int32
		done := make(chan struct{})
		h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Idempotency-Key") != wim.Key {
				t.Error("the request changed keys")
			}
			switch requests.Add(1) {
			case 1:
				time.Sleep(5 * time.Second)
				booked.Add(1)
				close(done)
			case 2:
				http.Error(w, "still working", http.StatusConflict)
			default:
				<-done
				w.WriteHeader(http.StatusCreated)
			}
		})
		err := client(t, h, Config{}).Pay(t.Context(), wim)
		if err != nil || requests.Load() != 3 || booked.Load() != 1 {
			t.Errorf("%d requests, %d booked, %v", requests.Load(), booked.Load(), err)
		}
	})
}

func TestPayStopsWhenCanceled(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := client(t, &fakebank.Bank{Status: 503}, Config{Pause: time.Hour})
		ctx, cancel := context.WithCancel(t.Context())
		time.AfterFunc(time.Millisecond, cancel)
		start := time.Now()
		if err := c.Pay(ctx, wim); !errors.Is(err, context.Canceled) || time.Since(start) > time.Second {
			t.Errorf("after %v: %v", time.Since(start), err)
		}
	})
}
