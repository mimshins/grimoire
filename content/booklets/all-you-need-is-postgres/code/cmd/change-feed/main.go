// Command change-feed prints the changes of a few tables as lines of JSON
// (chapter 18). Create the slot first.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"delivery/audit"
	"delivery/pg"
)

func main() {
	slot := flag.String("slot", "price_feed", "logical slot to read")
	tables := flag.String("tables", "delivery.menu_items", "tables, separated by commas")
	hide := flag.String("hide", "actor", "prefixes of messages to leave out")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	out := json.NewEncoder(os.Stdout)
	f := audit.Feed{
		Pool: pool, Slot: *slot, Tables: *tables, Hide: *hide,
		Batch: 1000, Poll: time.Second,
		Handle: func(_ context.Context, changes []audit.Change) error {
			for _, c := range changes {
				if err := out.Encode(c); err != nil {
					return err
				}
			}
			return nil
		},
	}
	if err := f.Run(ctx); err != nil {
		log.Fatal(err)
	}
}
