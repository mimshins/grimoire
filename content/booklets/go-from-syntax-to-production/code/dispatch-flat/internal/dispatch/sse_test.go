package dispatch

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"
)

func TestStream(t *testing.T) {
	t.Run("http/1.1", func(t *testing.T) { testStream(t, "http://example.com") })
	t.Run("http/2", func(t *testing.T) { testStream(t, "https://example.com") })
}

// testStream is quiet for longer than writeTimeout, which only HTTP/2 minds.
func testStream(t *testing.T, url string) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			err := stream(r.Context(), w, time.Second, 15*time.Second, 4,
				func(_ context.Context, after int64) (trackUpdate, error) {
					switch {
					case time.Since(start) >= 20*time.Second:
						return trackUpdate{Delivered: true}, nil
					case after == 4:
						return trackUpdate{Positions: []Position{{ID: 5, Point: Point{Lat: 1, Lng: 2}}}}, nil
					}
					return trackUpdate{}, nil
				})
			if err != nil {
				t.Error(err)
			}
		}))
		server.EnableHTTP2 = true
		resp, err := server.Client().Get(url)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		want := "retry: 2000\n\n" +
			"id: 5\nevent: position\ndata: {\"at\":\"0001-01-01T00:00:00Z\",\"lat\":1,\"lng\":2}\n\n" +
			": ping\n\n" +
			"event: delivered\ndata: {}\n\n"
		if string(body) != want {
			t.Errorf("stream = %q, want %q", body, want)
		}
	})
}
