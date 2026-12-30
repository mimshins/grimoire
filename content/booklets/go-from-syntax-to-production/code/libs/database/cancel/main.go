// Command cancel gives a slow query 200 milliseconds, and then looks at what
// became of the query and of its connection.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"time"

	"example.com/libs/database/dburl"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	before := ask(db, "SELECT pg_backend_pid()")
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err = db.ExecContext(ctx, "SELECT pg_sleep(60)")
	fmt.Println("took:", time.Since(start).Round(10*time.Millisecond))
	fmt.Println("error:", err)
	fmt.Println("deadline exceeded:", errors.Is(err, context.DeadlineExceeded))

	time.Sleep(100 * time.Millisecond)
	fmt.Println("same connection:", before == ask(db, "SELECT pg_backend_pid()"))
	fmt.Println("still sleeping:", ask(db, `
		SELECT count(*) FROM pg_stat_activity
		WHERE state = 'active' AND query = 'SELECT pg_sleep(60)'`))
}

func ask(db *sql.DB, query string) int {
	var answer int
	err := db.QueryRowContext(context.Background(), query).Scan(&answer)
	if err != nil {
		log.Fatal(err)
	}
	return answer
}
