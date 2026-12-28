// Command refund asks for the refund of one dish, as the app would (chapter 12).
package main

import (
	"context"
	"flag"
	"fmt"
	"log"

	"delivery/flow"
	"delivery/flow/refund"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

func main() {
	order := flag.Int64("order", 999963, "order id")
	line := flag.Int("line", 1, "line of the order")
	key := flag.String("key", "", "idempotency key of the request")
	flag.Parse()
	if *key == "" {
		log.Fatal("a request needs a -key")
	}

	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	var id string
	err = pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) (err error) {
		id, err = flow.Once(ctx, tx, *key, []int64{*order, int64(*line)}, func() (string, error) {
			return refund.Outside{}.Request(ctx, tx, *order, int16(*line))
		})
		return err
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(id)
}
