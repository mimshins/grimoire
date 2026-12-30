package web

import (
	"context"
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

// TestWriteTimeout has a handler that works for longer than the server's
// WriteTimeout. On HTTP/1.1 it never finds out.
func TestWriteTimeout(t *testing.T) {
	tests := []struct {
		url      string
		wait     time.Duration
		message  string
		canceled bool
	}{
		{"http://dispatch/report", 20 * time.Second, "EOF", false},
		{"https://dispatch/report", 15 * time.Second, "INTERNAL_ERROR", true},
	}
	for _, tt := range tests {
		synctest.Test(t, func(t *testing.T) {
			var written error
			var canceled bool
			server := httptest.NewTestServer(t, http.HandlerFunc(
				func(w http.ResponseWriter, r *http.Request) {
					time.Sleep(20 * time.Second)
					_, written = fmt.Fprint(w, "your report")
					canceled = r.Context().Err() != nil
				}))
			server.EnableHTTP2 = true
			server.Config.WriteTimeout = 15 * time.Second

			start := time.Now()
			_, err := server.Client().Get(tt.url)
			waited := time.Since(start)
			time.Sleep(10 * time.Second) // let the handler finish
			synctest.Wait()
			t.Logf("client after %v: %v", waited, err)
			t.Logf("handler: write error %v, canceled %t", written, canceled)
			if err == nil || !strings.Contains(err.Error(), tt.message) || waited != tt.wait {
				t.Errorf("client: %v after %v", err, waited)
			}
			if canceled != tt.canceled {
				t.Errorf("handler canceled: %t", canceled)
			}
		})
	}
}

func Example_limitReader() {
	const onDuty = "Aya, Joost, Wim"
	names, err := io.ReadAll(io.LimitReader(strings.NewReader(onDuty), 10))
	fmt.Printf("%s, %v\n", names, err)

	r := httptest.NewRequest("POST", "/shifts", strings.NewReader(onDuty))
	names, err = io.ReadAll(http.MaxBytesReader(httptest.NewRecorder(), r.Body, 10))
	fmt.Printf("%s, %v\n", names, err)
	// Output:
	// Aya, Joost, <nil>
	// Aya, Joost, http: request body too large
}

// uploads gives one route more time than the server's ReadTimeout allows.
func uploads(
	limit int64, patience time.Duration, save func(io.Reader) error,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		out := http.NewResponseController(w)
		until := time.Now().Add(patience)
		err := errors.Join(
			out.SetReadDeadline(until),
			out.SetWriteDeadline(until.Add(15*time.Second)), // time to say it failed
		)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		if err := save(http.MaxBytesReader(w, r.Body, limit)); err != nil {
			http.Error(w, "the photo did not arrive", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func TestUploadOutlivesReadTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var saved []byte
		server := httptest.NewTestServer(t, uploads(1<<20, 2*time.Minute, func(r io.Reader) (err error) {
			saved, err = io.ReadAll(r)
			return err
		}))
		server.Config.ReadTimeout = 10 * time.Second
		server.Config.WriteTimeout = 15 * time.Second

		body, phone := io.Pipe()
		go func() {
			for range 6 {
				io.WriteString(phone, "photo ")
				time.Sleep(10 * time.Second)
			}
			phone.Close()
		}()
		resp, err := server.Client().Post("http://dispatch/photos", "image/jpeg", body)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent || len(saved) != 36 {
			t.Errorf("status %d, %d bytes", resp.StatusCode, len(saved))
		}
	})
}

// TestSlowUploadGetsAnAnswer sends a photo that takes longer than a route's
// patience. The client must hear about it.
func TestSlowUploadGetsAnAnswer(t *testing.T) {
	for _, url := range []string{"http://dispatch/photos", "https://dispatch/photos"} {
		synctest.Test(t, func(t *testing.T) {
			server := httptest.NewTestServer(t, uploads(1<<20, time.Minute, func(r io.Reader) error {
				_, err := io.Copy(io.Discard, r)
				return err
			}))
			server.EnableHTTP2 = true
			server.Config.ReadTimeout = 10 * time.Second
			server.Config.WriteTimeout = 15 * time.Second

			body, phone := io.Pipe()
			defer phone.Close()
			go io.WriteString(phone, "half a photo")
			resp, err := server.Client().Post(url, "image/jpeg", body)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusBadRequest {
				t.Errorf("%s: status %d", url, resp.StatusCode)
			}
		})
	}
}

// TestShutdownWaitsForStreams shows that an open stream holds up Shutdown until
// somebody ends it.
func TestShutdownWaitsForStreams(t *testing.T) {
	for _, tell := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			stopping, stop := context.WithCancel(t.Context())
			defer stop()
			server := httptest.NewTestServer(t, http.HandlerFunc(
				func(w http.ResponseWriter, r *http.Request) {
					fmt.Fprint(w, ": hello\n\n")
					http.NewResponseController(w).Flush()
					select {
					case <-r.Context().Done():
					case <-stopping.Done():
					}
				}))
			if tell {
				server.Config.RegisterOnShutdown(stop)
			}
			resp, err := server.Client().Get("http://dispatch/events")
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()

			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			start := time.Now()
			err = server.Config.Shutdown(ctx)
			t.Logf("told %t: %v after %v", tell, err, time.Since(start))
			if tell != (err == nil) {
				t.Errorf("told %t: Shutdown = %v", tell, err)
			}
		})
	}
}
