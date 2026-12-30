package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"
)

func TestStreamSurvivesQuietOverHTTP2(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			stream, err := newEventStream(w)
			if err != nil {
				t.Error(err)
				return
			}
			time.Sleep(writeTimeout + time.Second)
			if err := stream.Heartbeat(); err != nil {
				t.Error(err)
			}
		}))
		server.EnableHTTP2 = true
		resp, err := server.Client().Get("https://example.com")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		if want := "retry: 2000\n\n: ping\n\n"; string(body) != want {
			t.Errorf("stream = %q, want %q", body, want)
		}
	})
}
