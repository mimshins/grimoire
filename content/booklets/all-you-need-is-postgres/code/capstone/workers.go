// Package capstone puts the parts of the platform together (chapter 22).
package capstone

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"strings"
	"time"

	"delivery/bus"
	"delivery/cache"
	"delivery/flow"
	"delivery/flow/refund"
	"delivery/geo"
	"delivery/queue"
	"delivery/scheduler"
	"delivery/timeseries"
	"delivery/vectors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const model = "all-MiniLM-L6-v2"

// Handlers does every kind of job on the platform.
func Handlers(
	pool *pgxpool.Pool, outside refund.Outside,
) map[string]queue.Handler {
	handlers := flow.Handlers(pool, outside.Flow())
	maps.Copy(handlers, timeseries.Handlers)
	handlers[vectors.JobKind] = vectors.Handler(pool,
		vectors.Recorded(pool, model))
	handlers["assign_courier"] = assign
	handlers["send_push"] = push(outside)
	handlers["sweep"] = scheduled(sweep)
	handlers["refresh_views"] = scheduled(refreshViews)
	return handlers
}

// assign gives the order a courier, and says so in the log of events.
func assign(_ context.Context, job queue.Job) (queue.Commit, error) {
	var p struct {
		OrderID int64 `json:"order_id"`
	}
	if err := json.Unmarshal(job.Payload, &p); err != nil {
		return nil, err
	}
	return func(ctx context.Context, tx pgx.Tx) error {
		if err := geo.AssignNearest(ctx, tx, p.OrderID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO events (topic, key, payload)
			SELECT 'order.status_changed', id::text, jsonb_build_object(
				'order_id', id, 'restaurant_id', restaurant_id, 'user_id', user_id,
				'total', total::text, 'status', status, 'courier_id', courier_id)
			FROM orders
			WHERE id = $1 AND courier_id IS NOT NULL`, p.OrderID)
		return err
	}, nil
}

// message is the payload of send_push. The event's id is the key that the push
// service gets, so a second attempt doesn't ring twice.
type message struct {
	EventID int64  `json:"event_id"`
	UserID  int64  `json:"user_id"`
	Text    string `json:"text"`
}

func push(outside refund.Outside) queue.Handler {
	return func(ctx context.Context, job queue.Job) (queue.Commit, error) {
		var m message
		if err := json.Unmarshal(job.Payload, &m); err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, outside.URL+"/push",
			strings.NewReader(string(job.Payload)))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Idempotency-Key", fmt.Sprintf("event-%d", m.EventID))
		res, err := outside.Client.Do(req)
		if err != nil {
			return nil, err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("push service answered %s", res.Status)
		}
		return nil, nil
	}
}

// Notifications tells customers where their food is.
func Notifications(pool *pgxpool.Pool) *bus.Consumer {
	return &bus.Consumer{
		Pool:   pool,
		Name:   "notifications",
		Topics: []string{"order.status_changed", "order.delivered"},
		Handle: notify,
	}
}

var texts = map[string]string{
	"picked_up": "Your food is on its way.",
	"delivered": "Your food is here.",
}

func notify(ctx context.Context, tx pgx.Tx, events []bus.Event) error {
	for _, e := range events {
		var order struct {
			UserID int64  `json:"user_id"`
			Status string `json:"status"`
		}
		if err := json.Unmarshal(e.Payload, &order); err != nil {
			return fmt.Errorf("event %d: %w", e.ID, err)
		}
		text, ok := texts[order.Status]
		if !ok {
			continue
		}
		if err := queue.Enqueue(ctx, tx, "send_push", message{e.ID, order.UserID, text}); err != nil {
			return err
		}
	}
	return nil
}

// scheduled is for scheduled work that is all SQL.
func scheduled(do func(context.Context, pgx.Tx) error) queue.Handler {
	return scheduler.Handler(func(context.Context, scheduler.Run) (queue.Commit, error) {
		return do, nil
	})
}

func sweep(ctx context.Context, tx pgx.Tx) error {
	if _, err := cache.Sweep(ctx, tx); err != nil {
		return err
	}
	// A bucket that nobody has touched for a minute is full again.
	// A window counts until the next one is over.
	_, err := tx.Exec(ctx, `
		WITH b AS (DELETE FROM rate_buckets WHERE updated_at < now() - interval '1 minute')
		DELETE FROM rate_windows WHERE starts_at < now() - interval '30 minutes'`)
	return err
}

func refreshViews(ctx context.Context, tx pgx.Tx) error {
	for _, view := range []string{"restaurant_summary", "menu_words"} {
		_, err := tx.Exec(ctx, "REFRESH MATERIALIZED VIEW CONCURRENTLY "+pgx.Identifier{view}.Sanitize())
		if err != nil {
			return fmt.Errorf("refresh %s: %w", view, err)
		}
	}
	return nil
}

// Phones plays the phones of the couriers who are at work when the seed ends:
// every half minute, each of them reports the place where they stand.
func Phones(ctx context.Context, pool *pgxpool.Pool) {
	for {
		_, err := pool.Exec(ctx, `
			WITH reported AS (
				UPDATE courier_locations SET recorded_at = now()
				WHERE recorded_at > (SELECT max(recorded_at) FROM courier_locations)
				                    - interval '2 minutes'
				RETURNING courier_id, recorded_at, location::geometry AS place
			)
			INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
			SELECT courier_id, recorded_at, ST_Y(place), ST_X(place) FROM reported`)
		if err != nil && ctx.Err() == nil {
			slog.Error("phones failed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
	}
}
