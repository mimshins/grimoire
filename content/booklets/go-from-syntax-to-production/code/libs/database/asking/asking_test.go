//go:build integration

package asking

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"time"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func open() *sql.DB {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	return db
}

func Example_null() {
	ctx, db := context.Background(), open()
	defer db.Close()

	const query = "SELECT ended_at FROM shifts WHERE id = 5012" // Wim, still on duty
	var ended time.Time
	fmt.Println(db.QueryRowContext(ctx, query).Scan(&ended))

	var maybe sql.Null[time.Time]
	err := db.QueryRowContext(ctx, query).Scan(&maybe)
	fmt.Println(maybe.Valid, maybe.V.IsZero(), err)
	// Output:
	// sql: Scan error on column index 0, name "ended_at": unsupported Scan, storing driver.Value type <nil> into type *time.Time
	// false true <nil>
}

func Example_any() {
	ctx, db := context.Background(), open()
	defer db.Close()

	var names []string
	err := db.QueryRowContext(ctx,
		"SELECT array_agg(name ORDER BY id) FROM couriers WHERE id = ANY($1)",
		[]int64{211, 212, 213}).Scan(&names)
	fmt.Printf("%q %v\n", names, err)
	// Output:
	// ["Daan Bakker" "Wim Dekker" "Femi Diallo"] <nil>
}

func Example_names() {
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close(ctx)

	const query = "SELECT name FROM couriers WHERE id = @courier"
	rows, _ := conn.Query(ctx, query, pgx.NamedArgs{"id": 212})
	_, err = pgx.CollectExactlyOneRow(rows, pgx.RowTo[string])
	fmt.Println(err)

	rows, _ = conn.Query(ctx, query, pgx.StrictNamedArgs{"id": 212})
	_, err = pgx.CollectExactlyOneRow(rows, pgx.RowTo[string])
	fmt.Println(err)

	type courier struct {
		ID   int64
		Name string
		Area string
	}
	rows, _ = conn.Query(ctx, "SELECT id, name, zone FROM couriers WHERE id = 212")
	_, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByName[courier])
	fmt.Println(err)
	// Output:
	// no rows in result set
	// rewrite query failed: argument courier found in sql query but not present in StrictNamedArgs
	// struct doesn't have corresponding row field zone
}
