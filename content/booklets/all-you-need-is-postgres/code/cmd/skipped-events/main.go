// Command skipped-events publishes events from eight connections, and counts how
// many of them reach a reader that remembers the last id, and a bus.Consumer.
package main

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"sync"
	"time"

	"delivery/bus"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	topic      = "lab.skipped"
	publishers = 8
	perClient  = 2500
)

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	pool, err := pg.Open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()

	// Both readers start at the end of the log, whatever is in it already.
	var last int64
	err = pool.QueryRow(ctx, "SELECT coalesce(max(id), 0) FROM events").Scan(&last)
	if err != nil {
		return err
	}
	_, err = pool.Exec(ctx, `
		INSERT INTO consumer_offsets (consumer, xid)
		VALUES ($1, pg_snapshot_xmin(pg_current_snapshot()))
		ON CONFLICT (consumer) DO UPDATE SET xid = EXCLUDED.xid, id = 0`, topic)
	if err != nil {
		return err
	}

	reading, stop := context.WithCancel(ctx)
	defer stop()
	var byID, byBus int
	var readers sync.WaitGroup
	readers.Go(func() { byID = lastID(reading, pool, last) })
	readers.Go(func() {
		c := bus.Consumer{Pool: pool, Name: topic, Topics: []string{topic}, Poll: time.Millisecond}
		c.Handle = func(_ context.Context, _ pgx.Tx, events []bus.Event) error {
			byBus += len(events)
			return nil
		}
		if err := c.Run(reading); err != nil {
			log.Print(err)
		}
	})

	var writers sync.WaitGroup
	for p := range publishers {
		writers.Go(func() {
			for n := range perClient {
				err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
					return bus.Publish(ctx, tx, topic, strconv.Itoa(p*perClient+n), struct{}{})
				})
				if err != nil {
					log.Print(err)
				}
			}
		})
	}
	writers.Wait()
	time.Sleep(time.Second)
	stop()
	readers.Wait()

	fmt.Printf("published        %6d\n", publishers*perClient)
	fmt.Printf("id > last_seen   %6d\n", byID)
	fmt.Printf("bus.Consumer     %6d\n", byBus)

	if _, err := pool.Exec(ctx, "DELETE FROM events WHERE topic = $1", topic); err != nil {
		return err
	}
	_, err = pool.Exec(ctx, "DELETE FROM consumer_offsets WHERE consumer = $1", topic)
	return err
}

// lastID is the reader that looks right and is not.
func lastID(ctx context.Context, pool *pgxpool.Pool, last int64) (seen int) {
	for ctx.Err() == nil {
		rows, _ := pool.Query(ctx, `
			SELECT id FROM events
			WHERE id > $1 AND topic = $2
			ORDER BY id LIMIT 100`, last, topic)
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			if ctx.Err() == nil {
				log.Print(err)
			}
			continue
		}
		if len(ids) > 0 {
			last = ids[len(ids)-1]
			seen += len(ids)
		}
		time.Sleep(time.Millisecond)
	}
	return seen
}
