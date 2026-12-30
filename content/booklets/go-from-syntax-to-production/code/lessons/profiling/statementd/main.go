// Command statementd serves the statement of 2026 in six versions, and the
// profiles that led from each to the next.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"net/http/pprof"
	runtimepprof "runtime/pprof"
	"time"

	"example.com/lessons/profiling"
)

func main() {
	n := flag.Int("n", 120_000, "number of deliveries in the year")
	flag.Parse()
	year := profiling.Year(*n)
	register := profiling.RemoteRegister{
		URL:    "http://localhost:8128",
		Client: &http.Client{Timeout: 5 * time.Second},
	}
	mux := http.NewServeMux()
	for v, write := range []profiling.Statement{
		profiling.StatementV0, profiling.StatementV1, profiling.StatementV2,
		profiling.StatementV3, profiling.StatementV4, profiling.StatementV5,
	} {
		route := fmt.Sprintf("/v%d/statement", v)
		mux.Handle("GET "+route, labeled(route, serve(write, year, register)))
	}
	// A real server has these on a port that only operators reach (chapter 20).
	mux.HandleFunc("GET /debug/pprof/", pprof.Index)
	mux.HandleFunc("GET /debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("GET /debug/pprof/trace", pprof.Trace)

	server := &http.Server{
		Addr: "localhost:8127", Handler: mux, ReadHeaderTimeout: 5 * time.Second,
	}
	log.Fatal(server.ListenAndServe())
}

func serve(write profiling.Statement, year []profiling.Delivery,
	register profiling.Register) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/csv")
		out := &response{to: w}
		if err := write(r.Context(), out, year, register); err != nil {
			log.Print("statement: ", err)
			if out.started {
				panic(http.ErrAbortHandler) // half a file must not look whole
			}
			http.Error(w, "no statement", http.StatusBadGateway)
		}
	}
}

// response remembers whether any part of the answer is on its way.
type response struct {
	to      http.ResponseWriter
	started bool
}

func (r *response) Write(p []byte) (int, error) {
	r.started = true
	return r.to.Write(p)
}

// labeled marks the work done for a route, so that a profile can tell it apart.
func labeled(route string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		labels := runtimepprof.Labels("route", route)
		runtimepprof.Do(r.Context(), labels, func(ctx context.Context) {
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	})
}
