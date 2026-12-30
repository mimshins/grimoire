// Package httpapi serves shifts over HTTP.
package httpapi

import (
	"errors"
	"net/http"
	"time"

	"example.com/dispatch/internal/platform/httpx"
	"example.com/dispatch/internal/shifts"
)

type api struct{ service *shifts.Service }

// Register adds the shift routes to router.
func Register(router httpx.Router, service *shifts.Service) {
	a := api{service}
	router.Handle("GET /shifts", status, httpx.StaffOnly(a.list))
	router.Handle("POST /shifts", status, httpx.SignedIn(a.start))
	router.Handle("POST /shifts/{id}/end", status, httpx.SignedIn(a.end))
}

func status(err error) int {
	switch {
	case errors.Is(err, shifts.ErrNotFound), errors.Is(err, shifts.ErrUnknownCourier):
		return http.StatusNotFound
	case errors.Is(err, shifts.ErrOnDuty):
		return http.StatusConflict
	}
	return 0
}

type shiftBody struct {
	ID        int64     `json:"id"`
	CourierID int64     `json:"courier_id"`
	Courier   string    `json:"courier"`
	Zone      string    `json:"zone"`
	StartedAt time.Time `json:"started_at"`
	EndedAt   time.Time `json:"ended_at,omitzero"`
}

func body(s shifts.Shift) shiftBody {
	return shiftBody{
		ID: s.ID, CourierID: s.Courier.ID, Courier: s.Courier.Name, Zone: s.Courier.Zone,
		StartedAt: s.StartedAt, EndedAt: s.EndedAt,
	}
}

func (a api) list(w http.ResponseWriter, r *http.Request) error {
	open, err := a.service.OnDuty(r.Context())
	if err != nil {
		return err
	}
	bodies := make([]shiftBody, len(open))
	for i, s := range open {
		bodies[i] = body(s)
	}
	return httpx.Respond(w, http.StatusOK, map[string]any{"shifts": bodies})
}

type startBody struct {
	CourierID int64 `json:"courier_id"`
}

// start puts the calling courier on duty. Staff say which courier.
func (a api) start(w http.ResponseWriter, r *http.Request, caller httpx.Caller) error {
	var req startBody
	if r.ContentLength != 0 {
		var err error
		if req, err = httpx.Decode[startBody](w, r); err != nil {
			return err
		}
	}
	if !caller.Staff {
		if req.CourierID != 0 && !caller.MayActFor(req.CourierID) {
			return httpx.ErrNotFound
		}
		req.CourierID = caller.CourierID
	}
	shift, err := a.service.Start(r.Context(), req.CourierID)
	if err != nil {
		return err
	}
	return httpx.Respond(w, http.StatusCreated, body(shift))
}

func (a api) end(w http.ResponseWriter, r *http.Request, caller httpx.Caller) error {
	id, err := httpx.PathID(r)
	if err != nil {
		return err
	}
	var shift shifts.Shift
	if caller.Staff {
		shift, err = a.service.End(r.Context(), id)
	} else {
		shift, err = a.service.EndOwn(r.Context(), id, caller.CourierID)
	}
	if err != nil {
		return err
	}
	return httpx.Respond(w, http.StatusOK, body(shift))
}
