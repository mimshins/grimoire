// Command hammer counts how many requests really pass a rate limit when many
// clients use one key on two servers at once (chapter 10).
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"delivery/limit"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	rate  = 10
	burst = 50
	key   = "restaurant:12"
)

var (
	clients = flag.Int("clients", 64, "requests in flight")
	length  = flag.Duration("for", 5*time.Second, "how long to send")
)

type middleware func(limit.DB) func(http.Handler) http.Handler

func main() {
	flag.Parse()
	ctx := context.Background()
	fmt.Printf("%-16s %8s %8s %8s\n", "", "sent", "passed", "at most")
	hammer(ctx, "read, then write", readThenWrite)
	hammer(ctx, "one statement", func(db limit.DB) func(http.Handler) http.Handler {
		return limit.Middleware(db, rate, burst, func(*http.Request) string { return key })
	})
}

func hammer(ctx context.Context, name string, limited middleware) {
	var servers [2]*httptest.Server
	for i := range servers {
		pool := open(ctx)
		defer pool.Close()
		if _, err := pool.Exec(ctx, "DELETE FROM rate_buckets WHERE key = $1", key); err != nil {
			log.Fatal(err)
		}
		servers[i] = httptest.NewServer(limited(pool)(http.HandlerFunc(
			func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "no new orders\n") })))
		defer servers[i].Close()
	}

	client := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: *clients}}
	var sent, passed atomic.Int64
	var wg sync.WaitGroup
	start := time.Now()
	for i := range *clients {
		wg.Go(func() {
			for time.Since(start) < *length {
				res, err := client.Get(servers[i%len(servers)].URL)
				if err != nil {
					log.Fatal(err)
				}
				io.Copy(io.Discard, res.Body)
				res.Body.Close()
				sent.Add(1)
				if res.StatusCode == http.StatusOK {
					passed.Add(1)
				}
			}
		})
	}
	wg.Wait()
	most := burst + rate*time.Since(start).Seconds()
	fmt.Printf("%-16s %8d %8d %8.0f\n", name, sent.Load(), passed.Load(), most)
}

func open(ctx context.Context) *pgxpool.Pool {
	url := os.Getenv("LIMIT_DATABASE_URL")
	if url == "" {
		url = os.Getenv("DATABASE_URL")
	}
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		log.Fatal(err)
	}
	return pool
}

// readThenWrite is the limiter that looks right and is not.
func readThenWrite(db limit.DB) func(http.Handler) http.Handler {
	allow := func(ctx context.Context) (ok bool, err error) {
		err = db.QueryRow(ctx, `
			SELECT coalesce((
				SELECT tokens + $2::float8 * extract(epoch FROM now() - updated_at)::float8 >= 1
				FROM rate_buckets WHERE key = $1), true)`, key, rate).Scan(&ok)
		if err != nil || !ok {
			return false, err
		}
		_, err = db.Exec(ctx, `
			INSERT INTO rate_buckets AS b (key, tokens, updated_at)
			VALUES ($1, $3::float8 - 1, now())
			ON CONFLICT (key) DO UPDATE
			SET tokens = least($3, b.tokens + $2 *
			      extract(epoch FROM now() - b.updated_at)::float8) - 1,
			    updated_at = now()`, key, rate, burst)
		return true, err
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ok, err := allow(r.Context())
			if err != nil {
				log.Fatal(err)
			}
			if !ok {
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
