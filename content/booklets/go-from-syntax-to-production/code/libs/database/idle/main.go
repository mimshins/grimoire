// Command idle runs 4,000 short queries from 20 goroutines, once with the
// default number of idle connections and once with 20.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"sync"
	"time"

	"example.com/libs/database/dburl"
	_ "github.com/jackc/pgx/v5/stdlib"
)

const (
	workers = 20
	each    = 200
)

func measure(idle int) (took time.Duration, closed int64, err error) {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		return 0, 0, err
	}
	defer db.Close()
	db.SetMaxOpenConns(workers)
	db.SetMaxIdleConns(idle)

	errs := make([]error, workers)
	start := time.Now()
	var wg sync.WaitGroup
	for w := range workers {
		wg.Go(func() {
			for range each {
				var name string
				errs[w] = db.QueryRowContext(context.Background(),
					"SELECT name FROM couriers WHERE id = $1", 212).Scan(&name)
				if errs[w] != nil {
					return
				}
				time.Sleep(time.Millisecond) // the rest of the job
			}
		})
	}
	wg.Wait()
	return time.Since(start), db.Stats().MaxIdleClosed, errors.Join(errs...)
}

func main() {
	for _, idle := range []int{2, workers} {
		took, closed, err := measure(idle)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("%2d idle: %5.2f s, %4d connections thrown away\n",
			idle, took.Seconds(), closed)
	}
}
