// Command live shows a courier's ride to anybody who opens its page. It streams
// server-sent events with the stream function of Dispatch and needs no
// database, because the ride is made up.
package main

import (
	"context"
	_ "embed"
	"encoding/json/v2"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"time"
)

//go:embed page.html
var page []byte

// Position is one point of the ride.
type Position struct {
	ID  int64   `json:"-"`
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// ride moves one step each second, from the restaurant to the customer.
type ride struct {
	start time.Time
	steps int64
}

func (r ride) after(id int64) trackUpdate {
	var update trackUpdate
	now := min(int64(time.Since(r.start).Seconds()), r.steps)
	for id++; id <= now; id++ {
		update.Positions = append(update.Positions, Position{
			ID:  id,
			Lat: float64(520907+4*id) / 10000,
			Lng: float64(51214+2*id) / 10000,
		})
	}
	update.Delivered = now == r.steps
	return update
}

// naive is a first version. It has no ids, and it never notices that the
// customer has gone.
func (r ride) naive(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	var last int64
	for {
		for _, p := range r.after(last).Positions {
			data, _ := json.Marshal(p)
			fmt.Fprintf(w, "data: %s\n\n", data)
			w.(http.Flusher).Flush()
			last = p.ID
		}
		time.Sleep(time.Second)
	}
}

func (r ride) events(stopping context.Context) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		last, err := strconv.ParseInt(req.Header.Get("Last-Event-ID"), 10, 64)
		if err != nil {
			last = 0
		}
		ctx, cancel := context.WithCancel(req.Context())
		defer cancel()
		defer context.AfterFunc(stopping, cancel)()

		err = stream(ctx, w, time.Second, 15*time.Second, last,
			func(_ context.Context, after int64) (trackUpdate, error) {
				return r.after(after), nil
			})
		if err != nil && ctx.Err() == nil {
			log.Print("stream: ", err)
		}
	}
}

func main() {
	addr := flag.String("addr", "localhost:8080", "`address` to listen on")
	steps := flag.Int64("steps", 120, "length of the ride in `seconds`")
	timeouts := flag.Bool("timeouts", true, "whether the server has any")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	stopping, stopStreams := context.WithCancel(context.Background())
	defer stopStreams()
	r := ride{start: time.Now(), steps: *steps}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) { w.Write(page) })
	mux.HandleFunc("GET /naive", r.naive)
	mux.HandleFunc("GET /events", r.events(stopping))

	server := &http.Server{Addr: *addr, Handler: mux}
	if *timeouts {
		server.ReadHeaderTimeout = 5 * time.Second
		server.ReadTimeout = 10 * time.Second
		server.WriteTimeout = 15 * time.Second
		server.IdleTimeout = time.Minute
	}
	server.RegisterOnShutdown(stopStreams)
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	log.Print("open http://", *addr)
	select {
	case err := <-failed:
		log.Fatal(err)
	case <-ctx.Done():
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		log.Fatal("shutdown: ", err)
	}
	log.Print("stopped")
}
