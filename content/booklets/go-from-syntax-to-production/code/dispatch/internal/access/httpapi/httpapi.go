// Package httpapi serves signing in and out over HTTP.
package httpapi

import (
	"errors"
	"net/http"
	"time"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/platform/httpx"
)

type api struct{ service *access.Service }

// Register adds the session routes to router.
func Register(router httpx.Router, service *access.Service) {
	a := api{service}
	router.Handle("POST /sessions", status, a.signIn)
	router.Handle("DELETE /sessions", status, httpx.CourierOnly(a.signOut))
}

func status(err error) int {
	switch {
	case errors.Is(err, access.ErrBadCredentials):
		return http.StatusUnauthorized
	case errors.Is(err, access.ErrTooManyAttempts):
		return http.StatusTooManyRequests
	}
	return 0
}

func (a api) signIn(w http.ResponseWriter, r *http.Request) error {
	req, err := httpx.Decode[struct {
		CourierID int64  `json:"courier_id"`
		PIN       string `json:"pin"`
	}](w, r)
	if err != nil {
		return err
	}
	session, err := a.service.SignIn(r.Context(), req.CourierID, req.PIN)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	return httpx.Respond(w, http.StatusCreated, struct {
		Token     string    `json:"token"`
		ExpiresAt time.Time `json:"expires_at"`
	}{session.Token, session.ExpiresAt})
}

// signOut ends the session whose token the request carries.
func (a api) signOut(w http.ResponseWriter, r *http.Request, _ int64) error {
	if err := a.service.SignOut(r.Context(), httpx.BearerToken(r)); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
