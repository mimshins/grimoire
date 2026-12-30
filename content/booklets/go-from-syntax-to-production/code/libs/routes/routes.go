// Package routes sets up the same routes twice: with the standard library and
// with chi.
package routes

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

// Handlers are what the routes lead to.
type Handlers struct {
	Track, RunPayouts, ShowPayouts http.HandlerFunc
}

// Middleware wraps a handler in another one.
type Middleware = func(http.Handler) http.Handler

// Standard uses net/http only. Each group with its own middleware is a mux.
func Standard(h Handlers, staff Middleware) http.Handler {
	payouts := http.NewServeMux()
	payouts.HandleFunc("POST /payouts/{week}", h.RunPayouts)
	payouts.HandleFunc("GET /payouts/{week}", h.ShowPayouts)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /track/{token}", h.Track)
	mux.Handle("/payouts/", staff(payouts))
	return mux
}

// Chi says the same in chi's words.
func Chi(h Handlers, staff Middleware) http.Handler {
	r := chi.NewRouter()
	r.Get("/track/{token}", h.Track)
	r.Route("/payouts/{week}", func(r chi.Router) {
		r.Use(staff)
		r.Post("/", h.RunPayouts)
		r.Get("/", h.ShowPayouts)
	})
	return r
}
