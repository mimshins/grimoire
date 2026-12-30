// Package postgres keeps orders and offers in Postgres.
package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"example.com/dispatch/internal/offers"
	platform "example.com/dispatch/internal/platform/postgres"
	"example.com/money/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository implements [offers.Repository].
type Repository struct{ db *pgxpool.Pool }

// New returns a repository on a migrated database.
func New(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

const orderColumns = `id, restaurant_id, restaurant,
	pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
	food_minor, tip_minor, currency, status, coalesce(courier_id, 0),
	ready_at, assigned_at, delivered_at, tracking_token`

func scanOrder(row pgx.CollectableRow) (offers.Order, error) {
	var o offers.Order
	var food, tip int64
	var code string
	var assigned, delivered *time.Time
	err := row.Scan(&o.ID, &o.RestaurantID, &o.Restaurant,
		&o.Pickup.Lat, &o.Pickup.Lng, &o.Dropoff.Lat, &o.Dropoff.Lng,
		&food, &tip, &code, &o.Status, &o.CourierID,
		&o.ReadyAt, &assigned, &delivered, &o.TrackingToken)
	if err != nil {
		return offers.Order{}, err
	}
	currency, err := money.ParseCurrency(code)
	if err != nil {
		return offers.Order{}, fmt.Errorf("order %d: %w", o.ID, err)
	}
	o.Food, o.Tip = money.New(food, currency), money.New(tip, currency)
	if assigned != nil {
		o.AssignedAt = *assigned
	}
	if delivered != nil {
		o.DeliveredAt = *delivered
	}
	return o, nil
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func queryOrder(ctx context.Context, db querier, sql string, args ...any) (offers.Order, error) {
	rows, err := db.Query(ctx, sql, args...)
	if err != nil {
		return offers.Order{}, err
	}
	order, err := pgx.CollectExactlyOneRow(rows, scanOrder)
	if errors.Is(err, pgx.ErrNoRows) {
		return offers.Order{}, offers.ErrNotFound
	}
	return order, err
}

func (r *Repository) ids(ctx context.Context, sql string, args ...any) ([]int64, error) {
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

// Add implements [offers.Repository].
func (r *Repository) Add(ctx context.Context, o offers.Order) error {
	_, err := r.db.Exec(ctx, `
		INSERT INTO orders (id, restaurant_id, restaurant,
			pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
			food_minor, tip_minor, currency, status, ready_at, tracking_token)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
		o.ID, o.RestaurantID, o.Restaurant,
		o.Pickup.Lat, o.Pickup.Lng, o.Dropoff.Lat, o.Dropoff.Lng,
		o.Food.Minor(), o.Tip.Minor(), o.Food.Currency().Code(),
		o.Status, o.ReadyAt, o.TrackingToken)
	if platform.IsUniqueViolation(err) {
		return offers.ErrExists
	}
	return err
}

// Order implements [offers.Repository].
func (r *Repository) Order(ctx context.Context, id int64) (offers.Order, error) {
	return queryOrder(ctx, r.db, "SELECT "+orderColumns+" FROM orders WHERE id = $1", id)
}

// OrderByToken implements [offers.Repository].
func (r *Repository) OrderByToken(ctx context.Context, token string) (offers.Order, error) {
	return queryOrder(ctx, r.db,
		"SELECT "+orderColumns+" FROM orders WHERE tracking_token = $1", token)
}

// Waiting implements [offers.Repository]. It returns at most 100 orders; the
// next call finds the rest.
func (r *Repository) Waiting(ctx context.Context, now time.Time) ([]int64, error) {
	return r.ids(ctx, `
		SELECT id FROM orders o
		WHERE status = 'ready' AND NOT EXISTS (SELECT 1 FROM offers f
			WHERE f.order_id = o.id AND f.status = 'open' AND f.expires_at > $1)
		ORDER BY ready_at, id
		LIMIT 100`, now)
}

// Offered implements [offers.Repository].
func (r *Repository) Offered(ctx context.Context, orderID int64) ([]int64, error) {
	return r.ids(ctx, "SELECT courier_id FROM offers WHERE order_id = $1", orderID)
}

// Carrying implements [offers.Repository].
func (r *Repository) Carrying(ctx context.Context) ([]int64, error) {
	return r.ids(ctx, "SELECT courier_id FROM orders WHERE status = 'assigned'")
}

// SaveOffers implements [offers.Repository].
func (r *Repository) SaveOffers(
	ctx context.Context, orderID int64, batch []offers.Offer, now time.Time,
) ([]offers.Offer, error) {
	saved := append([]offers.Offer(nil), batch...)
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		// The row lock makes a second sender wait, and then see our offers.
		order, err := lockOrder(ctx, tx, orderID)
		if err != nil {
			return err
		}
		if order.Status != offers.Ready {
			return offers.ErrNotReady
		}
		var open bool
		err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM offers
			WHERE order_id = $1 AND status = 'open' AND expires_at > $2)`,
			orderID, now).Scan(&open)
		if err != nil {
			return err
		}
		if open {
			return offers.ErrAlreadyOffered
		}
		for i := range saved {
			o := &saved[i]
			err := tx.QueryRow(ctx, `
				INSERT INTO offers (order_id, courier_id, meters, status, created_at, expires_at)
				VALUES ($1, $2, $3, 'open', $4, $5) RETURNING id`,
				o.OrderID, o.CourierID, o.Meters, now, o.ExpiresAt).Scan(&o.ID)
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return saved, nil
}

func lockOrder(ctx context.Context, tx pgx.Tx, id int64) (offers.Order, error) {
	return queryOrder(ctx, tx, "SELECT "+orderColumns+" FROM orders WHERE id = $1 FOR UPDATE", id)
}

// OpenOffers implements [offers.Repository].
func (r *Repository) OpenOffers(
	ctx context.Context, courierID int64, now time.Time,
) ([]offers.Offer, error) {
	rows, err := r.db.Query(ctx, `
		SELECT id, order_id, courier_id, meters, expires_at FROM offers
		WHERE courier_id = $1 AND status = 'open' AND expires_at > $2
		ORDER BY id`, courierID, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (offers.Offer, error) {
		var o offers.Offer
		err := row.Scan(&o.ID, &o.OrderID, &o.CourierID, &o.Meters, &o.ExpiresAt)
		return o, err
	})
}

// Accept implements [offers.Repository].
func (r *Repository) Accept(
	ctx context.Context, offerID, courierID int64, now time.Time,
) (offers.Order, error) {
	var order offers.Order
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		var orderID int64
		err := tx.QueryRow(ctx, "SELECT order_id FROM offers WHERE id = $1 AND courier_id = $2",
			offerID, courierID).Scan(&orderID)
		if errors.Is(err, pgx.ErrNoRows) {
			return offers.ErrNotFound
		}
		if err != nil {
			return err
		}
		// Everyone who wants this order queues on its row. Locking it before
		// touching any offer keeps two acceptances from deadlocking.
		current, err := lockOrder(ctx, tx, orderID)
		if err != nil {
			return err
		}
		if current.Status != offers.Ready {
			order = current
			return repeated(ctx, tx, offerID)
		}
		order, err = assign(ctx, tx, offerID, orderID, courierID, now)
		return err
	})
	if err != nil {
		return offers.Order{}, err
	}
	return order, nil
}

// repeated allows an accept of an order that is no longer ready only if this
// offer is the one that won it.
func repeated(ctx context.Context, tx pgx.Tx, offerID int64) error {
	var won bool
	err := tx.QueryRow(ctx,
		"SELECT status = 'accepted' FROM offers WHERE id = $1", offerID).Scan(&won)
	if err != nil {
		return err
	}
	if !won {
		return offers.ErrTaken
	}
	return nil
}

// assign writes an acceptance. The caller holds the lock on the order.
func assign(
	ctx context.Context, tx pgx.Tx, offerID, orderID, courierID int64, now time.Time,
) (offers.Order, error) {
	tag, err := tx.Exec(ctx, `UPDATE offers SET status = 'accepted'
		WHERE id = $1 AND status = 'open' AND expires_at > $2`, offerID, now)
	if err != nil {
		return offers.Order{}, err
	}
	if tag.RowsAffected() == 0 {
		return offers.Order{}, offers.ErrExpired
	}
	order, err := queryOrder(ctx, tx, `UPDATE orders
		SET status = 'assigned', courier_id = $2, assigned_at = $3
		WHERE id = $1 RETURNING `+orderColumns, orderID, courierID, now)
	if platform.IsUniqueViolation(err) {
		return offers.Order{}, offers.ErrBusy
	}
	if err != nil {
		return offers.Order{}, err
	}
	_, err = tx.Exec(ctx,
		"UPDATE offers SET status = 'closed' WHERE order_id = $1 AND status = 'open'", orderID)
	return order, err
}

// expireOffers takes the order row before its offers, as Accept does: two
// transactions that lock in one order cannot deadlock. An order that someone is
// working on is skipped, and the next round finds it.
const expireOffers = `
	WITH idle AS (
		SELECT o.id FROM orders o
		WHERE EXISTS (SELECT 1 FROM offers f
			WHERE f.order_id = o.id AND f.status = 'open' AND f.expires_at <= $1)
		FOR UPDATE SKIP LOCKED
	)
	UPDATE offers SET status = 'expired' FROM idle
	WHERE offers.order_id = idle.id AND offers.status = 'open' AND offers.expires_at <= $1`

// Expire implements [offers.Repository].
func (r *Repository) Expire(ctx context.Context, now time.Time) (int, error) {
	tag, err := r.db.Exec(ctx, expireOffers, now)
	return int(tag.RowsAffected()), err
}

// Deliver implements [offers.Repository].
func (r *Repository) Deliver(
	ctx context.Context, orderID, courierID int64, meters int, now time.Time,
) (offers.Order, error) {
	var order offers.Order
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		var err error
		order, err = queryOrder(ctx, tx, `UPDATE orders
			SET status = 'delivered', delivered_at = $3
			WHERE id = $1 AND courier_id = $2 AND status = 'assigned'
			RETURNING `+orderColumns, orderID, courierID, now)
		if errors.Is(err, offers.ErrNotFound) {
			// The same courier may be telling us again.
			order, err = queryOrder(ctx, tx, "SELECT "+orderColumns+` FROM orders
				WHERE id = $1 AND courier_id = $2 AND status = 'delivered'`,
				orderID, courierID)
			if errors.Is(err, offers.ErrNotFound) {
				return offers.ErrNotAssigned
			}
			return err
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx,
			"INSERT INTO delivery_legs (order_id, courier_id, meters) VALUES ($1, $2, $3)",
			orderID, courierID, meters)
		return err
	})
	if err != nil {
		return offers.Order{}, err
	}
	return order, nil
}

// Legs implements [offers.Repository].
func (r *Repository) Legs(ctx context.Context, from, to time.Time) ([]offers.Leg, error) {
	rows, err := r.db.Query(ctx, `
		SELECT l.order_id, l.courier_id, l.meters, o.tip_minor, o.currency
		FROM delivery_legs l JOIN orders o ON o.id = l.order_id
		WHERE o.status = 'delivered' AND o.delivered_at >= $1 AND o.delivered_at < $2
		ORDER BY l.order_id, l.courier_id`, from, to)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (offers.Leg, error) {
		var l offers.Leg
		var tip int64
		var code string
		if err := row.Scan(&l.OrderID, &l.CourierID, &l.Meters, &tip, &code); err != nil {
			return offers.Leg{}, err
		}
		currency, err := money.ParseCurrency(code)
		l.Tip = money.New(tip, currency)
		return l, err
	})
}
