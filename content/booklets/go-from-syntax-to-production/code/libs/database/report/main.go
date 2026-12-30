// Command report prints the average tip of each courier. One of them has not
// delivered anything. Build it with the tag "broken" to lose half the report.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"

	"example.com/libs/database/dburl"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type average struct {
	courier int64
	cents   int64
}

const averagesSQL = `
	SELECT courier, tips / deliveries
	FROM (VALUES (211, 900, 3), (212, 1250, 5), (213, 0, 0), (214, 700, 2))
		AS week (courier, tips, deliveries)`

func main() {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	all, err := averages(context.Background(), db)
	for _, a := range all {
		fmt.Printf("courier %d: %d cents per delivery\n", a.courier, a.cents)
	}
	fmt.Println("error:", err)
}
