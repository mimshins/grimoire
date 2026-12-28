package limit

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// Allow takes a token from the bucket of key, and reports false when there is
// none. The bucket holds burst tokens, at least 1, and gains rate per second.
func Allow(ctx context.Context, db DB, key string, rate, burst float64) (bool, error) {
	return passed(key, db.QueryRow(ctx, `
		INSERT INTO rate_buckets AS b (key, tokens, updated_at)
		VALUES ($1, $3::float8 - 1, now())
		ON CONFLICT (key) DO UPDATE
		SET tokens = least($3, b.tokens + $2 *
		      extract(epoch FROM now() - b.updated_at)::float8) - 1,
		    updated_at = now()
		WHERE least($3, b.tokens + $2 *
		      extract(epoch FROM now() - b.updated_at)::float8) >= 1
		RETURNING true`, key, rate, burst))
}

// AllowInWindow lets about limit calls through in any period as long as window.
// It counts every call that it lets through, and none that it refuses. It weighs the hits of the previous window by how much of it is still in view.
func AllowInWindow(ctx context.Context, db DB, key string, limit int, window time.Duration) (bool, error) {
	return passed(key, db.QueryRow(ctx, `
		WITH this AS (
			SELECT date_bin($3, now(), 'epoch') AS starts_at
		), before AS (
			SELECT coalesce(sum(w.hits), 0) * (1 - extract(epoch FROM now() - this.starts_at)
			                                     / extract(epoch FROM $3::interval)) AS hits
			FROM this
			LEFT JOIN rate_windows AS w ON w.key = $1 AND w.starts_at = this.starts_at - $3
			GROUP BY this.starts_at
		)
		INSERT INTO rate_windows AS w (key, starts_at, hits)
		SELECT $1, this.starts_at, 1 FROM this, before WHERE before.hits + 1 <= $2
		ON CONFLICT (key, starts_at) DO UPDATE SET hits = w.hits + 1
		WHERE (SELECT hits FROM before) + w.hits + 1 <= $2
		RETURNING true`, key, limit, window))
}

func passed(key string, row pgx.Row) (ok bool, err error) {
	err = row.Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("rate limit %s: %w", key, err)
	}
	return ok, nil
}

// patience is how long a request waits for the limiter before it goes on without.
const patience = 250 * time.Millisecond

// Middleware answers 429 to a client that has used up its bucket. When the
// limiter itself fails, the request goes through. Give it a pool of its own, or
// slow requests that use up a shared one switch the limiter off.
func Middleware(db DB, rate, burst float64, key func(*http.Request) string) func(http.Handler) http.Handler {
	retryAfter := strconv.Itoa(int(math.Ceil(1 / rate)))
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), patience)
			ok, err := Allow(ctx, db, key(r), rate, burst)
			cancel()
			switch {
			case r.Context().Err() != nil:
				return // the client has hung up
			case err != nil:
				slog.Warn("rate limiter failed, request let through", "error", err)
			case !ok:
				w.Header().Set("Retry-After", retryAfter)
				http.Error(w, "too many requests", http.StatusTooManyRequests)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
