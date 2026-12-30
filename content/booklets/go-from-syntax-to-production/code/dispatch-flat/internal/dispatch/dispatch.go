// Package dispatch is the courier side of the platform: shifts, offers,
// positions, tracking and payouts.
package dispatch

import (
	"errors"
	"fmt"
	"math"
	"time"

	"example.com/money"
)

// Errors that callers can match with [errors.Is].
var (
	ErrNotFound       = errors.New("not found")
	ErrInvalid        = errors.New("invalid request")
	ErrUnknownCourier = errors.New("unknown courier")
	ErrOnDuty         = errors.New("courier is already on duty")
	ErrOffDuty        = errors.New("courier is not on duty")
	ErrExists         = errors.New("order already exists")
	ErrNotReady       = errors.New("order is not waiting for a courier")
	ErrAlreadyOffered = errors.New("order already has open offers")
	ErrTaken          = errors.New("order was taken")
	ErrExpired        = errors.New("offer is no longer open")
	ErrBusy           = errors.New("courier already carries an order")
	ErrNotAssigned    = errors.New("order is not assigned to this courier")
	ErrWeekOpen       = errors.New("week has not ended")
)

// Status is where an order is in its life.
type Status string

// The statuses of an order.
const (
	Ready     Status = "ready"
	Assigned  Status = "assigned"
	Delivered Status = "delivered"
)

// Point is a place on the map.
type Point struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

func (p Point) valid() bool {
	return p.Lat >= -90 && p.Lat <= 90 && p.Lng >= -180 && p.Lng <= 180
}

// meters is the distance between two points, flat-earth style, which is good to
// a fraction of a percent inside one city.
func meters(a, b Point) int {
	const perDegree = 111_195
	north := (b.Lat - a.Lat) * perDegree
	east := (b.Lng - a.Lng) * perDegree * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	return int(math.Round(math.Hypot(north, east)))
}

// Shift is a stretch of time a courier is on duty.
type Shift struct {
	ID        int64     `json:"id"`
	CourierID int64     `json:"courier_id"`
	Courier   string    `json:"courier"`
	Zone      string    `json:"zone"`
	StartedAt time.Time `json:"started_at"`
	EndedAt   time.Time `json:"ended_at,omitzero"`
}

// Order is an order that needs, has, or had a courier.
type Order struct {
	ID            int64        `json:"id"`
	RestaurantID  int64        `json:"restaurant_id"`
	Restaurant    string       `json:"restaurant"`
	Pickup        Point        `json:"pickup"`
	Dropoff       Point        `json:"dropoff"`
	Food          money.Amount `json:"food"`
	Tip           money.Amount `json:"tip"`
	Status        Status       `json:"status"`
	CourierID     int64        `json:"courier_id,omitzero"`
	ReadyAt       time.Time    `json:"ready_at"`
	AssignedAt    time.Time    `json:"assigned_at,omitzero"`
	DeliveredAt   time.Time    `json:"delivered_at,omitzero"`
	TrackingToken string       `json:"-"`
	TrackingURL   string       `json:"tracking_url,omitzero"`
}

// Offer asks one courier whether they take an order.
type Offer struct {
	ID        int64     `json:"id,omitzero"`
	OrderID   int64     `json:"order_id"`
	CourierID int64     `json:"courier_id"`
	Meters    int       `json:"meters"`
	ExpiresAt time.Time `json:"expires_at"`
}

// Position is where a courier was at some moment.
type Position struct {
	ID int64     `json:"-"`
	At time.Time `json:"at"`
	Point
}

// Payout is what one courier earned in one week.
type Payout struct {
	CourierID  int64        `json:"courier_id"`
	Deliveries int          `json:"deliveries"`
	Fees       money.Amount `json:"fees"`
	Tips       money.Amount `json:"tips"`
	Total      money.Amount `json:"total"`
}

// PayoutRun is the result of paying, or previewing, a week.
type PayoutRun struct {
	Week    string   `json:"week"`
	DryRun  bool     `json:"dry_run,omitzero"`
	Created int      `json:"created"`
	Payouts []Payout `json:"payouts"`
}

// Week is a week of work, Monday 00:00 UTC up to the next Monday.
type Week struct{ start time.Time }

// ParseWeek reads the date of a Monday, such as "2027-01-04".
func ParseWeek(s string) (Week, error) {
	start, err := time.Parse(time.DateOnly, s)
	if err != nil || start.Weekday() != time.Monday {
		return Week{}, fmt.Errorf("%w: week %q is not the date of a Monday", ErrInvalid, s)
	}
	return Week{start: start}, nil
}

// PreviousWeek returns the last week that ended before now.
func PreviousWeek(now time.Time) Week {
	day := now.UTC().Truncate(24 * time.Hour)
	sinceMonday := (int(day.Weekday()) + 6) % 7
	return Week{start: day.AddDate(0, 0, -sinceMonday-7)}
}

// Start is the first instant of the week.
func (w Week) Start() time.Time { return w.start }

// End is the first instant after the week.
func (w Week) End() time.Time { return w.start.AddDate(0, 0, 7) }

// String returns the date of the Monday.
func (w Week) String() string { return w.start.Format(time.DateOnly) }
