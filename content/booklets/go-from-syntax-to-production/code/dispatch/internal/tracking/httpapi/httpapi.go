// Package httpapi serves positions and live tracking over HTTP.
package httpapi

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/platform/httpx"
	"example.com/dispatch/internal/tracking"
)

type api struct {
	service  *tracking.Service
	stopping context.Context
}

// Register adds the tracking routes to router. When stopping ends, the event
// streams close, so that the server can shut down.
func Register(router httpx.Router, service *tracking.Service, stopping context.Context) {
	a := api{service, stopping}
	router.Handle("POST /couriers/{id}/positions", status, httpx.CourierOnly(a.record))
	router.Handle("GET /track/{token}", status, a.show)
	router.Stream("GET /track/{token}/events", status, a.events)
}

func status(err error) int {
	switch {
	case errors.Is(err, tracking.ErrInvalid):
		return http.StatusBadRequest
	case errors.Is(err, tracking.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, tracking.ErrOffDuty):
		return http.StatusConflict
	}
	return 0
}

func (a api) record(w http.ResponseWriter, r *http.Request, courierID int64) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	if id != courierID {
		return httpx.ErrNotFound
	}
	at, err := httpx.Decode[geo.Point](w, r)
	if err != nil {
		return err
	}
	if err := a.service.Record(r.Context(), courierID, at); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// show is what the customer's page shows: no names, no money.
func (a api) show(w http.ResponseWriter, r *http.Request) error {
	d, err := a.service.Delivery(r.Context(), r.PathValue("token"))
	if err != nil {
		return err
	}
	return httpx.Respond(w, http.StatusOK, map[string]any{
		"order_id":   d.OrderID,
		"restaurant": d.Restaurant,
		"status":     d.Status,
	})
}

func (a api) events(w http.ResponseWriter, r *http.Request) error {
	token := r.PathValue("token")
	// Look the token up first: once the stream starts, it is too late for 404.
	if _, err := a.service.Delivery(r.Context(), token); err != nil {
		return err
	}
	// A browser that reconnects says which event it saw last. Anything that is
	// not a number means start from the beginning.
	after, err := strconv.ParseInt(r.Header.Get("Last-Event-ID"), 10, 64)
	if err != nil {
		after = 0
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	defer context.AfterFunc(a.stopping, cancel)()

	stream, err := newEventStream(w)
	if err == nil {
		err = a.service.Follow(ctx, token, after, stream)
	}
	// A client that hangs up is not a failure.
	if ctx.Err() != nil {
		return nil
	}
	return err
}

// writeTimeout is how long one event may wait for room in the kernel's send
// buffer. A client that vanished is found later, by TCP.
const writeTimeout = 10 * time.Second

// eventStream is a [tracking.Listener] that writes server-sent events.
type eventStream struct {
	w   http.ResponseWriter
	out *http.ResponseController
}

func newEventStream(w http.ResponseWriter) (eventStream, error) {
	s := eventStream{w: w, out: http.NewResponseController(w)}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	return s, s.send("retry: 2000\n\n")
}

func (s eventStream) send(format string, args ...any) error {
	if err := s.out.SetWriteDeadline(time.Now().Add(writeTimeout)); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(s.w, format, args...); err != nil {
		return err
	}
	if err := s.out.Flush(); err != nil {
		return err
	}
	// HTTP/2 resets the stream when a deadline passes, write or no write.
	return s.out.SetWriteDeadline(time.Time{})
}

// Position implements [tracking.Listener].
func (s eventStream) Position(p tracking.Position) error {
	data, err := json.Marshal(struct {
		At time.Time `json:"at"`
		geo.Point
	}{p.At, p.Point})
	if err != nil {
		return err
	}
	return s.send("id: %d\nevent: position\ndata: %s\n\n", p.ID, data)
}

// Delivered implements [tracking.Listener].
func (s eventStream) Delivered() error { return s.send("event: delivered\ndata: {}\n\n") }

// Heartbeat implements [tracking.Listener] with a comment, which keeps proxies
// from dropping a quiet connection.
func (s eventStream) Heartbeat() error { return s.send(": ping\n\n") }
