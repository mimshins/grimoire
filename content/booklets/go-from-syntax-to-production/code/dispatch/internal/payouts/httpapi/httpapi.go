// Package httpapi serves payouts over HTTP.
package httpapi

import (
	"errors"
	"net/http"

	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/platform/httpx"
	"example.com/money/v2"
)

type api struct{ service *payouts.Service }

// Register adds the payout routes to router.
func Register(router httpx.Router, service *payouts.Service) {
	a := api{service}
	router.Handle("POST /payouts/{week}", status, httpx.StaffOnly(a.pay))
	router.Handle("GET /payouts/{week}", status, httpx.StaffOnly(a.list))
}

func status(err error) int {
	switch {
	case errors.Is(err, payouts.ErrInvalidWeek):
		return http.StatusBadRequest
	case errors.Is(err, payouts.ErrWeekOpen):
		return http.StatusConflict
	}
	return 0
}

type payoutBody struct {
	CourierID  int64        `json:"courier_id"`
	Deliveries int          `json:"deliveries"`
	Fees       money.Amount `json:"fees"`
	Tips       money.Amount `json:"tips"`
	Total      money.Amount `json:"total"`
}

type runBody struct {
	Week    string       `json:"week"`
	DryRun  bool         `json:"dry_run,omitzero"`
	Created int          `json:"created"`
	Payouts []payoutBody `json:"payouts"`
}

func body(run payouts.Run) runBody {
	list := make([]payoutBody, len(run.Payouts))
	for i, p := range run.Payouts {
		list[i] = payoutBody{
			CourierID: p.CourierID, Deliveries: p.Deliveries,
			Fees: p.Fees, Tips: p.Tips, Total: p.Total,
		}
	}
	return runBody{
		Week: run.Week.String(), DryRun: run.DryRun, Created: run.Created, Payouts: list,
	}
}

func (a api) pay(w http.ResponseWriter, r *http.Request) error {
	week, err := payouts.ParseWeek(r.PathValue("week"))
	if err != nil {
		return err
	}
	run, err := a.service.Pay(r.Context(), week, httpx.DryRun(r))
	if err != nil {
		return err
	}
	return httpx.Respond(w, http.StatusOK, body(run))
}

func (a api) list(w http.ResponseWriter, r *http.Request) error {
	week, err := payouts.ParseWeek(r.PathValue("week"))
	if err != nil {
		return err
	}
	list, err := a.service.List(r.Context(), week)
	if err != nil {
		return err
	}
	return httpx.Respond(w, http.StatusOK, body(payouts.Run{Week: week, Payouts: list}))
}
