// Package writing holds the write paths of chapter 3: table reservations, and
// positions that arrive in bulk.
package writing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrTaken means that somebody else has the table at that time.
var ErrTaken = errors.New("table is taken")

// Booking is what a guest asks for.
type Booking struct {
	RestaurantID int64
	TableNo      int
	UserID       int64
	PartySize    int
	From, To     time.Time
}

// Reserve books a table. The constraint reservations_no_overlap decides.
func Reserve(ctx context.Context, pool *pgxpool.Pool, b Booking) error {
	tag, err := pool.Exec(ctx, `
		INSERT INTO reservations
			(restaurant_id, table_no, user_id, party_size, during)
		VALUES ($1, $2, $3, $4, tstzrange($5, $6))
		ON CONFLICT ON CONSTRAINT reservations_no_overlap DO NOTHING`,
		b.RestaurantID, b.TableNo, b.UserID, b.PartySize, b.From, b.To)
	if err != nil {
		return fmt.Errorf("reserve: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrTaken
	}
	return nil
}

// ReserveUnsafe looks first and writes second. Two guests can both look before
// either writes.
func ReserveUnsafe(ctx context.Context, pool *pgxpool.Pool, b Booking) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		return lookThenWrite(ctx, tx, b)
	})
}

// ReserveLocked makes the bookings of one restaurant take turns.
func ReserveLocked(ctx context.Context, pool *pgxpool.Pool, b Booking) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx,
			`SELECT FROM restaurants WHERE id = $1 FOR NO KEY UPDATE`,
			b.RestaurantID)
		if err != nil {
			return fmt.Errorf("lock restaurant: %w", err)
		}
		return lookThenWrite(ctx, tx, b)
	})
}

// ReserveSerializable lets Postgres find the conflict, and tries again.
func ReserveSerializable(ctx context.Context, pool *pgxpool.Pool, b Booking) error {
	opts := pgx.TxOptions{IsoLevel: pgx.Serializable}
	return pg.InTx(ctx, pool, opts, func(tx pgx.Tx) error {
		return lookThenWrite(ctx, tx, b)
	})
}

func lookThenWrite(ctx context.Context, tx pgx.Tx, b Booking) error {
	var taken bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT FROM reservations
			WHERE restaurant_id = $1 AND table_no = $2
			  AND status = 'confirmed' AND during && tstzrange($3, $4)
		)`, b.RestaurantID, b.TableNo, b.From, b.To).Scan(&taken)
	if err != nil {
		return fmt.Errorf("look for a reservation: %w", err)
	}
	if taken {
		return ErrTaken
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO reservations
			(restaurant_id, table_no, user_id, party_size, during)
		VALUES ($1, $2, $3, $4, tstzrange($5, $6))`,
		b.RestaurantID, b.TableNo, b.UserID, b.PartySize, b.From, b.To)
	if err != nil {
		return fmt.Errorf("insert reservation: %w", err)
	}
	return nil
}
