package web

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestDefaultClientWaits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewTestServer(t, http.HandlerFunc(
			func(w http.ResponseWriter, r *http.Request) { <-r.Context().Done() }))
		client := server.Client()

		ctx, cancel := context.WithTimeout(t.Context(), 24*time.Hour)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, "GET", "http://maps/ride", nil)
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		_, err = client.Do(req)
		t.Logf("without a timeout: %v after %v", err, time.Since(start))
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) != 24*time.Hour {
			t.Errorf("got %v after %v", err, time.Since(start))
		}

		client.Timeout = 2 * time.Second
		start = time.Now()
		_, err = Maps{BaseURL: "http://maps", Client: client}.Minutes(t.Context(), "Quiet Table 1644", "Bram")
		t.Logf("with one: %v after %v", err, time.Since(start))
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) != 2*time.Second {
			t.Errorf("got %v after %v", err, time.Since(start))
		}
	})
}

func TestMinutes(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("to") == "nowhere" {
			http.Error(w, "no such place", http.StatusNotFound)
			return
		}
		fmt.Fprint(w, `{"minutes":8}`)
	}))
	defer server.Close()
	maps := Maps{BaseURL: server.URL, Client: NewClient(2 * time.Second)}

	got, err := maps.Minutes(t.Context(), "Quiet Table 1644", "Bram Visser")
	if got != 8 || err != nil {
		t.Errorf("Minutes = %d, %v, want 8", got, err)
	}
	if _, err := maps.Minutes(t.Context(), "Quiet Table 1644", "nowhere"); err == nil {
		t.Error("a 404 is not an error")
	}
}

func TestRetrier(t *testing.T) {
	tests := []struct {
		name, method, key string
		answers           []int
		header            string
		wantTries         int
		wantStatus        int
		wantAtLeast       time.Duration
	}{
		{name: "third time lucky", method: "GET", answers: []int{503, 502, 200}, wantTries: 3, wantStatus: 200},
		{name: "gives up", method: "GET", answers: []int{503, 503, 503, 200}, wantTries: 3, wantStatus: 503},
		{name: "a bug stays a bug", method: "GET", answers: []int{500, 200}, wantTries: 1, wantStatus: 500},
		{name: "a post is sent once", method: "POST", answers: []int{503, 200}, wantTries: 1, wantStatus: 503},
		{name: "a post with a key", method: "POST", key: "1048211", answers: []int{503, 200}, wantTries: 2, wantStatus: 200},
		{name: "waits as told", method: "GET", answers: []int{429, 200}, header: "7", wantTries: 2, wantStatus: 200, wantAtLeast: 7 * time.Second},
		{name: "a day is too long", method: "GET", answers: []int{503, 200}, header: "86400", wantTries: 1, wantStatus: 503},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				tries := 0
				server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if body, err := io.ReadAll(r.Body); r.Method == "POST" && string(body) != "tip" {
						t.Errorf("try %d: body %q, %v", tries+1, body, err)
					}
					if tt.header != "" {
						w.Header().Set("Retry-After", tt.header)
					}
					w.WriteHeader(tt.answers[tries])
					tries++
				}))
				var body io.Reader
				if tt.method == "POST" {
					body = strings.NewReader("tip")
				}
				req, err := http.NewRequestWithContext(t.Context(), tt.method, "http://bank/", body)
				if err != nil {
					t.Fatal(err)
				}
				if tt.key != "" {
					req.Header.Set("Idempotency-Key", tt.key)
				}
				start := time.Now()
				resp, err := Retrier{Client: server.Client(), Tries: 3, Pause: 100 * time.Millisecond}.Do(req)
				if err != nil {
					t.Fatal(err)
				}
				defer resp.Body.Close()
				if resp.StatusCode != tt.wantStatus || tries != tt.wantTries {
					t.Errorf("status %d after %d tries, want %d after %d",
						resp.StatusCode, tries, tt.wantStatus, tt.wantTries)
				}
				if waited := time.Since(start); waited < tt.wantAtLeast || waited > tt.wantAtLeast+time.Second {
					t.Errorf("waited %v, want about %v", waited, tt.wantAtLeast)
				}
			})
		})
	}
}

func TestRetrierStopsWithItsContext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Retry-After", "20")
			w.WriteHeader(http.StatusServiceUnavailable)
		}))
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, "GET", "http://maps/ride", nil)
		if err != nil {
			t.Fatal(err)
		}
		_, err = Retrier{Client: server.Client(), Tries: 3, Pause: time.Second}.Do(req)
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("got %v", err)
		}
	})
}

func Example_protocols() {
	server := httptest.NewUnstartedServer(http.HandlerFunc(
		func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, r.Proto) }))
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()
	roots := server.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs

	ownTLS := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}}

	cloned := http.DefaultTransport.(*http.Transport).Clone()
	cloned.TLSClientConfig = &tls.Config{RootCAs: roots}

	for _, transport := range []*http.Transport{ownTLS, cloned} {
		resp, err := (&http.Client{Transport: transport}).Get(server.URL)
		if err != nil {
			fmt.Println(err)
			return
		}
		fmt.Println(resp.Proto)
		resp.Body.Close()
	}
	// Output:
	// HTTP/1.1
	// HTTP/2.0
}
