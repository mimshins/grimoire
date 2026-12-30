package routes

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBothRouteAlike(t *testing.T) {
	say := func(name, value string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprintf(w, "%s %s", name, r.PathValue(value))
		}
	}
	h := Handlers{say("track", "token"), say("run", "week"), say("show", "week")}
	staff := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Staff") == "" {
				http.Error(w, "staff only", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
	tests := []struct {
		method, path, staff string
		status              int
		body                string
	}{
		{"GET", "/track/K7QX", "", 200, "track K7QX"},
		{"POST", "/payouts/2027-01-04", "Nadia", 200, "run 2027-01-04"},
		{"GET", "/payouts/2027-01-04", "Nadia", 200, "show 2027-01-04"},
		{"GET", "/payouts/2027-01-04", "", 403, "staff only\n"},
		{"GET", "/nowhere", "", 404, "404 page not found\n"},
	}
	for name, router := range map[string]http.Handler{
		"standard": Standard(h, staff), "chi": Chi(h, staff),
	} {
		for _, tt := range tests {
			r := httptest.NewRequest(tt.method, tt.path, nil)
			r.Header.Set("Staff", tt.staff)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, r)
			if w.Code != tt.status || w.Body.String() != tt.body {
				t.Errorf("%s: %s %s = %d %q, want %d %q",
					name, tt.method, tt.path, w.Code, w.Body, tt.status, tt.body)
			}
		}
	}
}
