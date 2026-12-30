// Package postgres keeps payouts in Postgres.
package postgres

import (
	"context"
	"fmt"
	"time"

	"example.com/dispatch/internal/payouts"
	"example.com/money/v2"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository implements [payouts.Repository].
type Repository struct{ db *pgxpool.Pool }

// New returns a repository on a migrated database.
func New(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

// Save implements [payouts.Repository].
func (r *Repository) Save(
	ctx context.Context, week payouts.Week, batch []payouts.Payout, now time.Time,
) (int, error) {
	var created int
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		var lines [][]any
		// Every run inserts in courier order, so two runs cannot deadlock.
		for _, p := range batch {
			inserted, err := insert(ctx, tx, week, p, now)
			if err != nil {
				return err
			}
			if !inserted {
				continue
			}
			created++
			for _, l := range p.Lines {
				lines = append(lines,
					[]any{p.CourierID, week.Start(), l.OrderID, l.Fee.Minor(), l.Tip.Minor()})
			}
		}
		_, err := tx.CopyFrom(ctx, pgx.Identifier{"payout_lines"},
			[]string{"courier_id", "week", "order_id", "fee_minor", "tip_minor"},
			pgx.CopyFromRows(lines))
		return err
	})
	if err != nil {
		return 0, err
	}
	return created, nil
}

func insert(
	ctx context.Context, tx pgx.Tx, week payouts.Week, p payouts.Payout, now time.Time,
) (bool, error) {
	tag, err := tx.Exec(ctx, `
		INSERT INTO payouts
			(courier_id, week, deliveries, fees_minor, tips_minor, currency, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (courier_id, week) DO NOTHING`,
		p.CourierID, week.Start(), p.Deliveries,
		p.Fees.Minor(), p.Tips.Minor(), p.Total.Currency().Code(), now)
	return tag.RowsAffected() == 1, err
}

// List implements [payouts.Repository].
func (r *Repository) List(ctx context.Context, week payouts.Week) ([]payouts.Payout, error) {
	rows, err := r.db.Query(ctx, `
		SELECT courier_id, deliveries, fees_minor, tips_minor, currency
		FROM payouts WHERE week = $1 ORDER BY courier_id`, week.Start())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scan)
}

func scan(row pgx.CollectableRow) (payouts.Payout, error) {
	var p payouts.Payout
	var fees, tips int64
	var code string
	if err := row.Scan(&p.CourierID, &p.Deliveries, &fees, &tips, &code); err != nil {
		return payouts.Payout{}, err
	}
	currency, err := money.ParseCurrency(code)
	if err != nil {
		return payouts.Payout{}, fmt.Errorf("payout of courier %d: %w", p.CourierID, err)
	}
	p.Fees, p.Tips = money.New(fees, currency), money.New(tips, currency)
	p.Total, err = p.Fees.Add(p.Tips)
	return p, err
}
