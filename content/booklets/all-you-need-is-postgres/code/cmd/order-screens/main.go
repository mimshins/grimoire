// Command order-screens prints the order screens of one user, newest first. With
// -naive it loads them the way the old handlers did (chapter 20).
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	user := flag.Int64("user", 14571, "whose orders to print")
	limit := flag.Int("limit", 20, "how many orders")
	naive := flag.Bool("naive", false, "one query per table and row")
	flag.Parse()

	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	load := screens
	if *naive {
		load = naiveScreens
	}
	found, err := load(ctx, pool, *user, *limit)
	if err != nil {
		log.Fatal(err)
	}
	out := json.NewEncoder(os.Stdout)
	for _, s := range found {
		if err := out.Encode(s); err != nil {
			log.Fatal(err)
		}
	}
}

func screens(ctx context.Context, pool *pgxpool.Pool, user int64, limit int) ([]any, error) {
	rows, err := pool.Query(ctx, `
		SELECT screen FROM api.order_screens
		WHERE user_id = $1
		ORDER BY placed_at DESC, id DESC LIMIT $2`, user, limit)
	if err != nil {
		return nil, fmt.Errorf("read screens: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (any, error) {
		var doc json.RawMessage
		return doc, row.Scan(&doc)
	})
}
