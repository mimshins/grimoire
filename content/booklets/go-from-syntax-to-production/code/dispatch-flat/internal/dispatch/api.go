package dispatch

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// API serves Dispatch over HTTP.
type API struct {
	Store  *Store
	Logger *slog.Logger

	// PublicURL is where customers reach this server, for tracking links.
	PublicURL      string
	RequestTimeout time.Duration
	Poll           time.Duration
	Heartbeat      time.Duration
	// Stopping ends when the server shuts down. It closes the event streams.
	Stopping context.Context
}

// maxBody is the largest request body the API reads.
const maxBody = 64 << 10

type handler func(w http.ResponseWriter, r *http.Request) error

// Handler returns the routes of the API behind its middleware.
func (a *API) Handler() http.Handler {
	mux := http.NewServeMux()
	route := func(pattern string, h handler) {
		mux.Handle(pattern, withTimeout(a.RequestTimeout, a.handle(h)))
	}
	route("GET /healthz", a.health)
	route("GET /readyz", a.ready)
	route("GET /shifts", a.listShifts)
	route("POST /shifts", a.startShift)
	route("POST /shifts/{id}/end", a.endShift)
	route("POST /orders", a.addOrder)
	route("GET /orders/{id}", a.showOrder)
	route("POST /orders/{id}/offers", a.sendOffers)
	route("POST /orders/{id}/delivered", a.deliver)
	route("GET /couriers/{id}/offers", a.openOffers)
	route("POST /offers/{id}/accept", a.accept)
	route("POST /couriers/{id}/positions", a.addPosition)
	route("GET /track/{token}", a.track)
	// The event stream lives as long as the delivery, so it has no timeout.
	mux.Handle("GET /track/{token}/events", a.handle(a.events))
	route("POST /payouts/{week}", a.runPayouts)
	route("GET /payouts/{week}", a.showPayouts)
	return requestID(logRequests(a.Logger, recoverPanics(a.Logger, hidePath(mux))))
}

// handle turns an error from h into a response, and logs the ones that are
// our fault.
func (a *API) handle(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := h(w, r)
		if err == nil {
			return
		}
		status, message := statusOf(err), err.Error()
		// A 504 is our fault too, and only the log will say what was slow.
		if status >= http.StatusInternalServerError {
			a.Logger.ErrorContext(r.Context(), "request failed",
				"request_id", requestIDFrom(r.Context()), "error", err)
		}
		switch status {
		case http.StatusInternalServerError:
			message = "internal error"
		case http.StatusGatewayTimeout:
			message = "this took too long"
		}
		// A stream that already started cannot change its status.
		if w.Header().Get("Content-Type") == "text/event-stream" {
			return
		}
		if err := respond(w, status, map[string]string{"error": message}); err != nil {
			a.Logger.DebugContext(r.Context(), "write error response", "error", err)
		}
	})
}

func statusOf(err error) int {
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		return http.StatusRequestEntityTooLarge
	case errors.Is(err, ErrInvalid):
		return http.StatusBadRequest
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrUnknownCourier):
		return http.StatusNotFound
	case errors.Is(err, ErrOnDuty), errors.Is(err, ErrOffDuty), errors.Is(err, ErrExists),
		errors.Is(err, ErrNotReady), errors.Is(err, ErrAlreadyOffered),
		errors.Is(err, ErrTaken), errors.Is(err, ErrExpired), errors.Is(err, ErrBusy),
		errors.Is(err, ErrNotAssigned), errors.Is(err, ErrWeekOpen):
		return http.StatusConflict
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout
	}
	return http.StatusInternalServerError
}

func respond(w http.ResponseWriter, status int, body any) error {
	// Encode first. After the status is sent there is no taking it back, and a
	// failure would leave a 200 with half a body.
	data, err := json.Marshal(body, json.Deterministic(true))
	if err != nil {
		// Not %w: whatever went wrong inside, it is our fault, a 500.
		return errors.New("encode response: " + err.Error())
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err = w.Write(data)
	return err
}

// decode reads a JSON request body and refuses fields it does not know.
func decode[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	var v T
	body := http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.UnmarshalRead(body, &v, json.RejectUnknownMembers(true)); err != nil {
		return v, fmt.Errorf("%w: body: %w", ErrInvalid, err)
	}
	return v, nil
}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("%w: id %q", ErrInvalid, r.PathValue("id"))
	}
	return id, nil
}

type courierRequest struct {
	CourierID int64 `json:"courier_id"`
}

func (a *API) health(w http.ResponseWriter, _ *http.Request) error {
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *API) ready(w http.ResponseWriter, r *http.Request) error {
	if a.Stopping.Err() != nil || a.Store.Ping(r.Context()) != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return nil
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *API) listShifts(w http.ResponseWriter, r *http.Request) error {
	shifts, err := a.Store.OnDuty(r.Context())
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, map[string]any{"shifts": shifts})
}

func (a *API) startShift(w http.ResponseWriter, r *http.Request) error {
	req, err := decode[courierRequest](w, r)
	if err != nil {
		return err
	}
	shift, err := a.Store.StartShift(r.Context(), req.CourierID)
	if err != nil {
		return err
	}
	return respond(w, http.StatusCreated, shift)
}

func (a *API) endShift(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	shift, err := a.Store.EndShift(r.Context(), id)
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, shift)
}

func (a *API) respondOrder(w http.ResponseWriter, status int, o Order) error {
	o.TrackingURL = strings.TrimSuffix(a.PublicURL, "/") + "/track/" + o.TrackingToken
	return respond(w, status, o)
}

func (a *API) addOrder(w http.ResponseWriter, r *http.Request) error {
	// The request body is the Order itself. The store overwrites what a caller
	// may not set.
	req, err := decode[Order](w, r)
	if err != nil {
		return err
	}
	order, err := a.Store.AddOrder(r.Context(), req)
	if err != nil {
		return err
	}
	return a.respondOrder(w, http.StatusCreated, order)
}

func (a *API) showOrder(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	order, err := a.Store.Order(r.Context(), id)
	if err != nil {
		return err
	}
	return a.respondOrder(w, http.StatusOK, order)
}

func (a *API) sendOffers(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	dryRun := r.URL.Query().Get("dry_run") == "true"
	offers, err := a.Store.SendOffers(r.Context(), id, dryRun)
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, map[string]any{"offers": offers})
}

func (a *API) deliver(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decode[courierRequest](w, r)
	if err != nil {
		return err
	}
	ctx, cancel := outlive(r.Context())
	defer cancel()
	order, err := a.Store.Deliver(ctx, id, req.CourierID)
	if err != nil {
		return err
	}
	return a.respondOrder(w, http.StatusOK, order)
}

func (a *API) openOffers(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	offers, err := a.Store.OpenOffers(r.Context(), id)
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, map[string]any{"offers": offers})
}

func (a *API) accept(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decode[courierRequest](w, r)
	if err != nil {
		return err
	}
	order, err := a.Store.Accept(r.Context(), id, req.CourierID)
	if err != nil {
		return err
	}
	return a.respondOrder(w, http.StatusOK, order)
}

func (a *API) addPosition(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	at, err := decode[Point](w, r)
	if err != nil {
		return err
	}
	if err := a.Store.AddPosition(r.Context(), id, at); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// track is what the customer's page shows: no names, no money.
func (a *API) track(w http.ResponseWriter, r *http.Request) error {
	order, err := a.Store.OrderByToken(r.Context(), r.PathValue("token"))
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, map[string]any{
		"order_id":   order.ID,
		"restaurant": order.Restaurant,
		"status":     order.Status,
	})
}

func (a *API) events(w http.ResponseWriter, r *http.Request) error {
	token := r.PathValue("token")
	if _, err := a.Store.OrderByToken(r.Context(), token); err != nil {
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
	defer context.AfterFunc(a.Stopping, cancel)()

	err = stream(ctx, w, a.Poll, a.Heartbeat, after,
		func(ctx context.Context, after int64) (trackUpdate, error) {
			return a.Store.track(ctx, token, after)
		})
	// A client that hangs up is not a failure.
	if ctx.Err() != nil {
		return nil
	}
	return err
}

func (a *API) runPayouts(w http.ResponseWriter, r *http.Request) error {
	week, err := ParseWeek(r.PathValue("week"))
	if err != nil {
		return err
	}
	run, err := a.Store.RunPayouts(r.Context(), week, r.URL.Query().Get("dry_run") == "true")
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, run)
}

func (a *API) showPayouts(w http.ResponseWriter, r *http.Request) error {
	week, err := ParseWeek(r.PathValue("week"))
	if err != nil {
		return err
	}
	payouts, err := a.Store.Payouts(r.Context(), week)
	if err != nil {
		return err
	}
	return respond(w, http.StatusOK, PayoutRun{Week: week.String(), Payouts: payouts})
}
