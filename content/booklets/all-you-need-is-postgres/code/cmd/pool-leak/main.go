// Command pool-leak plays two restaurants whose screens all ask for Bram's order
// at the same time. Restaurant 1644 should see it and 1659 should not. The
// command counts the wrong answers. Run it as the role app.
package main

import (
	"context"
	"fmt"
	"log"
	"sync"
	"sync/atomic"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	owner    = 1644
	neighbor = 1659
	screens  = 8 // for each restaurant
	requests = 250
)

const query = "SELECT count(*) FROM orders WHERE id = 999963"

type ask func(ctx context.Context, pool *pgxpool.Pool, tenant int64) (found int, err error)

func perSession(ctx context.Context, pool *pgxpool.Pool, tenant int64) (found int, err error) {
	_, err = pool.Exec(ctx,
		"SELECT set_config('app.restaurant_id', $1::bigint::text, false)", tenant)
	if err != nil {
		return 0, err
	}
	err = pool.QueryRow(ctx, query).Scan(&found)
	return found, err
}

func perTransaction(ctx context.Context, pool *pgxpool.Pool, tenant int64) (found int, err error) {
	err = pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx,
			"SELECT set_config('app.restaurant_id', $1::bigint::text, true)", tenant)
		if err != nil {
			return err
		}
		return tx.QueryRow(ctx, query).Scan(&found)
	})
	return found, err
}

func main() {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	for _, way := range []struct {
		name string
		ask  ask
	}{{"per session", perSession}, {"per transaction", perTransaction}} {
		fmt.Printf("%-16s %4d of %d answers were wrong\n",
			way.name, wrong(ctx, pool, way.ask), 2*screens*requests)
		pool.Reset()
	}
}

func wrong(ctx context.Context, pool *pgxpool.Pool, f ask) int64 {
	var count atomic.Int64
	var wg sync.WaitGroup
	for _, tenant := range []int64{owner, neighbor} {
		want := 0
		if tenant == owner {
			want = 1
		}
		for range screens {
			wg.Go(func() {
				for range requests {
					found, err := f(ctx, pool, tenant)
					if err != nil {
						log.Fatal(err)
					}
					if found != want {
						count.Add(1)
					}
				}
			})
		}
	}
	wg.Wait()
	return count.Load()
}
