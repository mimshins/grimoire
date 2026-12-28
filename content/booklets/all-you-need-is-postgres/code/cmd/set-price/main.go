// Command set-price changes the price of a dish in somebody's name (chapter 18):
//
//	go run ./cmd/set-price -actor support:ruben 32872 12.00
package main

import (
	"context"
	"crypto/rand"
	"flag"
	"fmt"
	"log"

	"delivery/audit"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

func main() {
	actor := flag.String("actor", "", "who asks for the change")
	flag.Parse()
	if flag.NArg() != 2 {
		log.Fatal("usage: set-price -actor NAME ITEM_ID PRICE")
	}

	ctx := audit.WithActor(context.Background(),
		audit.Actor{Name: *actor, RequestID: rand.Text()})
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	if err := audit.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			UPDATE menu_items SET price = $2::text::numeric
			WHERE id = $1::text::bigint`, flag.Arg(0), flag.Arg(1))
		if err != nil {
			return fmt.Errorf("set price: %w", err)
		}
		if tag.RowsAffected() == 0 {
			return fmt.Errorf("no dish with id %s", flag.Arg(0))
		}
		return nil
	}); err != nil {
		log.Fatal(err)
	}
}
