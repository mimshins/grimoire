// Package geo knows where couriers are, and gives each order one that is near
// (chapter 15).
package geo

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// ErrNoCourier means that no free courier is near enough right now.
var ErrNoCourier = errors.New("geo: no free courier in reach")

const (
	maxPickupMeters = 5000
	maxAge          = 2 * time.Minute
)

// Position is a place on the map. Name the fields when you build one, because
// phones say latitude first and PostGIS says longitude first.
type Position struct {
	Latitude, Longitude float64
}

// Report stores the latest position of a courier. A report that arrives after a
// newer one changes nothing.
func Report(ctx context.Context, tx pgx.Tx, courierID int64, p Position, at time.Time) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO courier_locations AS l (courier_id, location, recorded_at)
		VALUES ($1, ST_Point($2, $3, 4326), $4)
		ON CONFLICT (courier_id) DO UPDATE
		SET location = EXCLUDED.location, recorded_at = EXCLUDED.recorded_at
		WHERE l.recorded_at < EXCLUDED.recorded_at`,
		courierID, p.Longitude, p.Latitude, at)
	if err != nil {
		return fmt.Errorf("report courier %d: %w", courierID, err)
	}
	return nil
}

// AssignNearest gives an order the nearest free courier in the restaurant's
// zone. An order that has a courier already, or needs none, is left alone.
// tx must be READ COMMITTED: the search has to see what the last holder of the
// lock committed.
func AssignNearest(ctx context.Context, tx pgx.Tx, orderID int64) error {
	_, err := tx.Exec(ctx, "SELECT FROM orders WHERE id = $1 FOR NO KEY UPDATE", orderID)
	if err != nil {
		return fmt.Errorf("lock order %d: %w", orderID, err)
	}
	_, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('dispatch', 0))")
	if err != nil {
		return fmt.Errorf("lock dispatch: %w", err)
	}
	var courierID *int64
	err = tx.QueryRow(ctx, `
		WITH pickup AS (
			SELECT p.location, z.area
			FROM orders AS o
			JOIN restaurants AS r ON r.id = o.restaurant_id
			CROSS JOIN LATERAL (
				SELECT ST_Point(r.longitude, r.latitude, 4326)::geography AS location
			) AS p
			JOIN delivery_zones AS z ON ST_Covers(z.area, p.location)
			WHERE o.id = $1
			ORDER BY z.id
			LIMIT 1
		)
		UPDATE orders
		SET courier_id = (
			SELECT l.courier_id
			FROM pickup AS p
			JOIN courier_locations AS l
			  ON ST_DWithin(l.location, p.location, $2)
			 AND ST_Covers(p.area, l.location)
			WHERE l.recorded_at > now() - $3::interval
			  AND NOT EXISTS (
			    SELECT FROM orders AS o
			    WHERE o.courier_id = l.courier_id
			      AND o.status IN ('placed', 'preparing', 'picked_up'))
			ORDER BY l.location <-> p.location
			LIMIT 1
		)
		WHERE id = $1 AND courier_id IS NULL AND status IN ('placed', 'preparing')
		RETURNING courier_id`, orderID, maxPickupMeters, maxAge).Scan(&courierID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("assign order %d: %w", orderID, err)
	}
	if courierID == nil {
		return ErrNoCourier
	}
	return nil
}
