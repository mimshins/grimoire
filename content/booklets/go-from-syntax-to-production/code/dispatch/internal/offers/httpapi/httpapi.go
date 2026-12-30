// Package httpapi serves orders and offers over HTTP.
package httpapi

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/platform/httpx"
	"example.com/money/v2"
)

type api struct {
	service   *offers.Service
	publicURL string
}

// Register adds the order and offer routes to router. publicURL is where
// customers reach the server, for tracking links.
func Register(router httpx.Router, service *offers.Service, publicURL string) {
	a := api{service, strings.TrimSuffix(publicURL, "/")}
	router.Handle("POST /orders", status, httpx.StaffOnly(a.add))
	router.Handle("GET /orders/{id}", status, httpx.SignedIn(a.show))
	router.Handle("POST /orders/{id}/offers", status, httpx.StaffOnly(a.send))
	router.Handle("POST /orders/{id}/delivered", status, httpx.CourierOnly(a.deliver))
	router.Handle("GET /couriers/{id}/offers", status, httpx.SignedIn(a.open))
	router.Handle("POST /offers/{id}/accept", status, httpx.CourierOnly(a.accept))
}

func status(err error) int {
	switch {
	case errors.Is(err, offers.ErrInvalid):
		return http.StatusBadRequest
	case errors.Is(err, offers.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, offers.ErrExists), errors.Is(err, offers.ErrNotReady),
		errors.Is(err, offers.ErrAlreadyOffered), errors.Is(err, offers.ErrTaken),
		errors.Is(err, offers.ErrExpired), errors.Is(err, offers.ErrBusy),
		errors.Is(err, offers.ErrNotAssigned):
		return http.StatusConflict
	}
	return 0
}

type newOrderBody struct {
	ID           int64        `json:"id"`
	RestaurantID int64        `json:"restaurant_id"`
	Restaurant   string       `json:"restaurant"`
	Pickup       geo.Point    `json:"pickup"`
	Dropoff      geo.Point    `json:"dropoff"`
	Food         money.Amount `json:"food"`
	Tip          money.Amount `json:"tip"`
}

type orderBody struct {
	newOrderBody
	Status      offers.Status `json:"status"`
	CourierID   int64         `json:"courier_id,omitzero"`
	ReadyAt     time.Time     `json:"ready_at"`
	AssignedAt  time.Time     `json:"assigned_at,omitzero"`
	DeliveredAt time.Time     `json:"delivered_at,omitzero"`
	TrackingURL string        `json:"tracking_url,omitzero"`
}

type offerBody struct {
	ID        int64     `json:"id,omitzero"`
	OrderID   int64     `json:"order_id"`
	CourierID int64     `json:"courier_id"`
	Meters    int       `json:"meters"`
	ExpiresAt time.Time `json:"expires_at"`
}

// respondOrder writes an order. The tracking link is the customer's key to the
// order, so only staff are shown it.
func respondOrder(w http.ResponseWriter, code int, o offers.Order, trackingURL string) error {
	return httpx.Respond(w, code, orderBody{
		newOrderBody: newOrderBody{
			ID: o.ID, RestaurantID: o.RestaurantID, Restaurant: o.Restaurant,
			Pickup: o.Pickup, Dropoff: o.Dropoff, Food: o.Food, Tip: o.Tip,
		},
		Status: o.Status, CourierID: o.CourierID,
		ReadyAt: o.ReadyAt, AssignedAt: o.AssignedAt, DeliveredAt: o.DeliveredAt,
		TrackingURL: trackingURL,
	})
}

func (a api) trackingURL(o offers.Order) string {
	return a.publicURL + "/track/" + o.TrackingToken
}

func respondOffers(w http.ResponseWriter, list []offers.Offer) error {
	bodies := make([]offerBody, len(list))
	for i, o := range list {
		bodies[i] = offerBody(o)
	}
	return httpx.Respond(w, http.StatusOK, map[string]any{"offers": bodies})
}

func (a api) add(w http.ResponseWriter, r *http.Request) error {
	req, err := httpx.Decode[newOrderBody](w, r)
	if err != nil {
		return err
	}
	order, err := a.service.Add(r.Context(), offers.Order{
		ID: req.ID, RestaurantID: req.RestaurantID, Restaurant: req.Restaurant,
		Pickup: req.Pickup, Dropoff: req.Dropoff, Food: req.Food, Tip: req.Tip,
	})
	if err != nil {
		return err
	}
	return respondOrder(w, http.StatusCreated, order, a.trackingURL(order))
}

func (a api) show(w http.ResponseWriter, r *http.Request, caller httpx.Caller) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	if !caller.Staff {
		order, err := a.service.CarriedOrder(r.Context(), id, caller.CourierID)
		if err != nil {
			return err
		}
		return respondOrder(w, http.StatusOK, order, "")
	}
	order, err := a.service.Order(r.Context(), id)
	if err != nil {
		return err
	}
	return respondOrder(w, http.StatusOK, order, a.trackingURL(order))
}

func (a api) send(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	sent, err := a.service.Send(r.Context(), id, httpx.DryRun(r))
	if err != nil {
		return err
	}
	return respondOffers(w, sent)
}

func (a api) deliver(w http.ResponseWriter, r *http.Request, courierID int64) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	ctx, cancel := httpx.Outlive(r.Context())
	defer cancel()
	order, err := a.service.Deliver(ctx, id, courierID)
	if err != nil {
		return err
	}
	return respondOrder(w, http.StatusOK, order, "")
}

func (a api) open(w http.ResponseWriter, r *http.Request, caller httpx.Caller) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	if !caller.MayActFor(id) {
		return httpx.ErrNotFound
	}
	open, err := a.service.OpenOffers(r.Context(), id)
	if err != nil {
		return err
	}
	return respondOffers(w, open)
}

func (a api) accept(w http.ResponseWriter, r *http.Request, courierID int64) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	order, err := a.service.Accept(r.Context(), id, courierID)
	if err != nil {
		return err
	}
	return respondOrder(w, http.StatusOK, order, "")
}
