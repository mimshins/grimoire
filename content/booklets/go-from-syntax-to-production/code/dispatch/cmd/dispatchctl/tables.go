package main

import (
	"encoding/json/v2"
	"fmt"
	"io"
	"strings"
	"time"
)

type layout[T any] struct {
	header []string
	row    func(T) []any
}

func (l layout[T]) write(w io.Writer, items []T) error {
	if _, err := fmt.Fprintln(w, strings.Join(l.header, "\t")); err != nil {
		return err
	}
	for _, item := range items {
		cells := make([]string, len(l.header))
		for i, v := range l.row(item) {
			cells[i] = fmt.Sprint(v)
		}
		if _, err := fmt.Fprintln(w, strings.Join(cells, "\t")); err != nil {
			return err
		}
	}
	return nil
}

// one prints a response that is a single object.
func one[T any](l layout[T]) func(io.Writer, []byte) error {
	return func(w io.Writer, response []byte) error {
		var item T
		if err := json.Unmarshal(response, &item); err != nil {
			return fmt.Errorf("read response: %w", err)
		}
		return l.write(w, []T{item})
	}
}

// listOf prints a response that holds a list under key.
func listOf[T any](key string, l layout[T]) func(io.Writer, []byte) error {
	return func(w io.Writer, response []byte) error {
		var body map[string]any
		if err := json.Unmarshal(response, &body); err != nil {
			return fmt.Errorf("read response: %w", err)
		}
		raw, err := json.Marshal(body[key])
		if err != nil {
			return err
		}
		var items []T
		if err := json.Unmarshal(raw, &items); err != nil {
			return fmt.Errorf("read response: %w", err)
		}
		return l.write(w, items)
	}
}

type shiftRow struct {
	ID        int64     `json:"id"`
	CourierID int64     `json:"courier_id"`
	Courier   string    `json:"courier"`
	Zone      string    `json:"zone"`
	StartedAt time.Time `json:"started_at"`
	EndedAt   time.Time `json:"ended_at"`
}

type orderRow struct {
	ID          int64  `json:"id"`
	Restaurant  string `json:"restaurant"`
	Status      string `json:"status"`
	CourierID   int64  `json:"courier_id"`
	Food        string `json:"food"`
	Tip         string `json:"tip"`
	TrackingURL string `json:"tracking_url"`
}

type offerRow struct {
	ID        int64     `json:"id"`
	OrderID   int64     `json:"order_id"`
	CourierID int64     `json:"courier_id"`
	Meters    int       `json:"meters"`
	ExpiresAt time.Time `json:"expires_at"`
}

type payoutRow struct {
	CourierID  int64  `json:"courier_id"`
	Deliveries int    `json:"deliveries"`
	Fees       string `json:"fees"`
	Tips       string `json:"tips"`
	Total      string `json:"total"`
}

func clock(t time.Time) string {
	if t.IsZero() {
		return "-"
	}
	return t.UTC().Format("Mon 15:04:05")
}

func shiftTable() layout[shiftRow] {
	return layout[shiftRow]{
		[]string{"SHIFT", "COURIER", "NAME", "ZONE", "STARTED", "ENDED"},
		func(s shiftRow) []any {
			return []any{s.ID, s.CourierID, s.Courier, s.Zone, clock(s.StartedAt), clock(s.EndedAt)}
		},
	}
}

func orderTable() layout[orderRow] {
	return layout[orderRow]{
		[]string{"ORDER", "RESTAURANT", "STATUS", "COURIER", "FOOD", "TIP", "TRACKING"},
		func(o orderRow) []any {
			return []any{o.ID, o.Restaurant, o.Status, o.CourierID, o.Food, o.Tip, o.TrackingURL}
		},
	}
}

func offerTable() layout[offerRow] {
	return layout[offerRow]{
		[]string{"OFFER", "ORDER", "COURIER", "METERS", "EXPIRES"},
		func(o offerRow) []any {
			return []any{o.ID, o.OrderID, o.CourierID, o.Meters, clock(o.ExpiresAt)}
		},
	}
}

func payoutTable() layout[payoutRow] {
	return layout[payoutRow]{
		[]string{"COURIER", "DELIVERIES", "FEES", "TIPS", "TOTAL"},
		func(p payoutRow) []any {
			return []any{p.CourierID, p.Deliveries, p.Fees, p.Tips, p.Total}
		},
	}
}

// printToken prints the token alone, so that a shell can capture it.
func printToken(w io.Writer, response []byte) error {
	var session struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(response, &session); err != nil {
		return fmt.Errorf("read response: %w", err)
	}
	_, err := fmt.Fprintln(w, session.Token)
	return err
}
