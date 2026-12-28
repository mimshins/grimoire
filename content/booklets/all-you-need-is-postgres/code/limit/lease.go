// Package limit has leases with fencing tokens, and rate limits (chapter 10).
package limit

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrLeaseLost means that somebody else has the lease, or that it ran out before
// it was renewed.
var ErrLeaseLost = errors.New("limit: lease lost")

// DB is a pool, a connection, or a transaction.
type DB interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Lease is one claim. After a failover two claims can have the same token, so the
// holder counts as well, and its name must be a new one for every claim.
type Lease struct {
	Name   string
	Holder string
	Token  int64
}

// Acquire takes the lease called name, unless somebody has it. Every new holder
// gets a higher token than the one before.
func Acquire(ctx context.Context, db DB, name, holder string, ttl time.Duration) (token int64, ok bool, err error) {
	err = db.QueryRow(ctx, `
		INSERT INTO leases AS l (name, holder, token, expires_at)
		VALUES ($1, $2, 1, now() + $3)
		ON CONFLICT (name) DO UPDATE
		SET holder = EXCLUDED.holder,
		    token = l.token + 1,
		    expires_at = EXCLUDED.expires_at
		WHERE l.expires_at <= now()
		RETURNING token`, name, holder, ttl).Scan(&token)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("acquire %s: %w", name, err)
	}
	return token, true, nil
}

// Renew makes a lease that hasn't run out last for another ttl from now.
func Renew(ctx context.Context, db DB, lease Lease, ttl time.Duration) error {
	return ours(db.Exec(ctx, `
		UPDATE leases SET expires_at = now() + $4
		WHERE name = $1 AND holder = $2 AND token = $3 AND expires_at > now()`,
		lease.Name, lease.Holder, lease.Token, ttl))
}

// Release ends the lease early. The row stays, because it holds the last token.
// A renewal that is still on its way can't bring back -infinity.
func Release(ctx context.Context, db DB, lease Lease) error {
	return ours(db.Exec(ctx, `
		UPDATE leases SET expires_at = '-infinity'
		WHERE name = $1 AND holder = $2 AND token = $3`,
		lease.Name, lease.Holder, lease.Token))
}

// Guard makes tx fail if the lease has gone to somebody else, and keeps anybody
// from taking it before tx ends. Call it first in every transaction that writes
// what the lease protects. Postgres ends tx after two seconds, because a holder
// that freezes here would keep the lease for as long as it sleeps.
func Guard(ctx context.Context, tx pgx.Tx, lease Lease) error {
	if _, err := tx.Exec(ctx, "SET LOCAL transaction_timeout = '2s'"); err != nil {
		return err
	}
	return ours(tx.Exec(ctx, `
		SELECT FROM leases
		WHERE name = $1 AND holder = $2 AND token = $3
		FOR SHARE`, lease.Name, lease.Holder, lease.Token))
}

func ours(tag pgconn.CommandTag, err error) error {
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrLeaseLost
	}
	return nil
}

// Hold runs work under the lease and renews it meanwhile. It reports false when
// somebody else has the lease. When the lease is lost or runs out, it cancels
// work's context. It adds a random part to holder, so that no two runs share one.
func Hold(ctx context.Context, pool *pgxpool.Pool, name, holder string, ttl time.Duration,
	work func(ctx context.Context, lease Lease) error) (bool, error) {
	lease := Lease{Name: name, Holder: holder + "/" + rand.Text()[:8]}
	ends := time.Now().Add(ttl)
	token, ok, err := Acquire(ctx, pool, name, lease.Holder, ttl)
	if err != nil || !ok {
		return false, err
	}
	lease.Token = token

	working, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		heartbeat(working, cancel, pool, lease, ttl, ends)
	}()

	err = work(working, lease)
	if cause := context.Cause(working); err != nil && cause != nil && !errors.Is(err, cause) {
		err = fmt.Errorf("%w: %w", cause, err)
	}
	cancel(nil)
	<-stopped
	return true, errors.Join(err, release(ctx, pool, lease))
}

func release(ctx context.Context, pool *pgxpool.Pool, lease Lease) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	err := Release(ctx, pool, lease)
	if errors.Is(err, ErrLeaseLost) {
		return nil
	}
	return err
}

// heartbeat renews the lease every third of its length. One failed renewal does
// no harm. A lost lease does, and so does one that ends before a renewal got
// through.
func heartbeat(ctx context.Context, cancel context.CancelCauseFunc, pool *pgxpool.Pool,
	lease Lease, ttl time.Duration, ends time.Time) {
	tick := time.NewTicker(ttl / 3)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			start := time.Now()
			try, done := context.WithDeadline(ctx, ends)
			err := Renew(try, pool, lease, ttl)
			done()
			if err == nil {
				ends = start.Add(ttl)
			} else if errors.Is(err, ErrLeaseLost) || !time.Now().Before(ends) {
				cancel(ErrLeaseLost)
				return
			}
		}
	}
}
