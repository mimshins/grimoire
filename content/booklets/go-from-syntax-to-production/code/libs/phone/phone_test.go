package phone

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestPhones(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	stopping, stop := context.WithCancel(ctx)
	defer stop()
	offers := make(chan Offer, 1)
	moved := make(chan Point, 1)
	phones := &Phones{
		Offers: func(int64) <-chan Offer { return offers },
		Moved: func(_ context.Context, courier int64, at Point) error {
			if courier != 212 {
				t.Errorf("courier %d moved", courier)
			}
			moved <- at
			return nil
		},
		Stopping: stopping,
	}
	mux := http.NewServeMux()
	mux.Handle("GET /couriers/{id}/phone", phones)
	server := httptest.NewServer(mux)
	defer server.Close()

	conn, _, err := websocket.Dial(ctx, server.URL+"/couriers/212/phone", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"lat":52.09,"lng":5.12}`)); err != nil {
		t.Fatal(err)
	}
	if got := <-moved; got != (Point{52.09, 5.12}) {
		t.Errorf("moved to %v", got)
	}

	offers <- Offer{ID: 1, Order: 1048211}
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := string(data), `{"id":1,"order":1048211}`; got != want {
		t.Errorf("offer %s, want %s", got, want)
	}

	stop()
	_, _, err = conn.Read(ctx)
	if got := websocket.CloseStatus(err); got != websocket.StatusGoingAway {
		t.Errorf("closed with %v (%v)", got, err)
	}
	phones.Wait()
}

// TestNoMoreOffers closes the offers of a courier. A closed channel is always
// ready, so without a check the phone would get empty offers for ever.
func TestNoMoreOffers(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	offers := make(chan Offer)
	close(offers)
	mux := http.NewServeMux()
	mux.Handle("GET /couriers/{id}/phone", &Phones{
		Offers:   func(int64) <-chan Offer { return offers },
		Stopping: ctx,
	})
	server := httptest.NewServer(mux)
	defer server.Close()

	conn, _, err := websocket.Dial(ctx, server.URL+"/couriers/212/phone", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	_, data, err := conn.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusGoingAway {
		t.Errorf("got %q, %v", data, err)
	}
}

func TestOtherSitesAreRefused(t *testing.T) {
	mux := http.NewServeMux()
	mux.Handle("GET /couriers/{id}/phone", &Phones{Stopping: t.Context()})
	server := httptest.NewServer(mux)
	defer server.Close()

	_, resp, err := websocket.Dial(t.Context(), server.URL+"/couriers/212/phone",
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"https://free-pizza.example"}}})
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Errorf("dial from another site: %v, %v", resp, err)
	}
}
