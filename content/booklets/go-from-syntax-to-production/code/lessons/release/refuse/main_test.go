package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRefuseOld(t *testing.T) {
	h := refuseOld(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	for agent, want := range map[string]int{
		"Go-http-client/1.1":                       http.StatusBadRequest,
		"Go-http-client/2.0":                       http.StatusBadRequest,
		"dispatchctl/v1.0.1":                       http.StatusNoContent,
		"dispatchctl/devel":                        http.StatusNoContent,
		"Mozilla/5.0 (compatible; Go-http-client)": http.StatusNoContent,
		"": http.StatusNoContent,
	} {
		r := httptest.NewRequestWithContext(t.Context(), "GET", "/orders/1039977", nil)
		r.Header.Set("User-Agent", agent)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Errorf("%q got %d, want %d", agent, w.Code, want)
		}
	}
}
