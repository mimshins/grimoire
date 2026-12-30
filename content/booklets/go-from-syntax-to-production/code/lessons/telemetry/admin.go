package telemetry

import (
	"expvar"
	"net/http"
	"net/http/pprof"
)

// Admin returns the pages that show the inside of the program. Serve it on a
// listener that only operators can reach.
func Admin() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /debug/pprof/", pprof.Index) // heap, goroutine, ...
	mux.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("GET /debug/pprof/trace", pprof.Trace)
	mux.Handle("GET /debug/vars", expvar.Handler())
	return mux
}
