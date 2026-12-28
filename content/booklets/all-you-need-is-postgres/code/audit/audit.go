// Package audit says who is behind a change, and reads changes back as a feed
// (chapter 18).
package audit

import (
	"context"
	"errors"
	"fmt"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrNoActor means that a write was about to happen in nobody's name.
var ErrNoActor = errors.New("audit: no actor in context")

// Actor is who asked for a change, and in which request.
type Actor struct {
	Name      string // "staff:selma", "support:ruben", "job:price-import"
	RequestID string
}

type actorKey struct{}

// WithActor is for the middleware that has just authenticated the request.
func WithActor(ctx context.Context, a Actor) context.Context {
	return context.WithValue(ctx, actorKey{}, a)
}

// InTx is pg.InTx for changes that end up in the audit log.
func InTx(ctx context.Context, pool *pgxpool.Pool, opts pgx.TxOptions, fn func(pgx.Tx) error) error {
	a, _ := ctx.Value(actorKey{}).(Actor)
	if a.Name == "" {
		return ErrNoActor
	}
	return pg.InTx(ctx, pool, opts, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			SELECT set_config('app.actor', $1, true),
			       set_config('app.request_id', $2, true)`, a.Name, a.RequestID)
		if err != nil {
			return fmt.Errorf("set actor: %w", err)
		}
		return fn(tx)
	})
}
