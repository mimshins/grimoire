// Command leak looks for three couriers near a restaurant, again and again,
// until the connection pool is empty.
package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"math"

	"example.com/libs/database/dburl"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type point struct{ lat, lng float64 }

func meters(a, b point) float64 {
	const perDegree = 111_195
	north := (b.lat - a.lat) * perDegree
	east := (b.lng - a.lng) * perDegree * math.Cos(a.lat*math.Pi/180)
	return math.Hypot(north, east)
}

// nearby returns up to three couriers within two kilometers of a restaurant.
// Whoever has been on duty longest comes first.
func nearby(ctx context.Context, db *sql.DB, at point) ([]int64, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT s.courier_id, p.lat, p.lng
		FROM shifts s
		CROSS JOIN LATERAL (
			SELECT lat, lng FROM positions
			WHERE courier_id = s.courier_id ORDER BY id DESC LIMIT 1
		) p
		WHERE s.ended_at IS NULL
		ORDER BY s.started_at, s.courier_id`)
	if err != nil {
		return nil, err
	}
	var found []int64
	for rows.Next() {
		var courier int64
		var seen point
		if err := rows.Scan(&courier, &seen.lat, &seen.lng); err != nil {
			return nil, err
		}
		if meters(seen, at) > 2000 {
			continue
		}
		found = append(found, courier)
		if len(found) == 3 {
			return found, nil
		}
	}
	return found, nil
}

func main() {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	db.SetMaxOpenConns(5)

	quietTable := point{52.0912, 5.1214}
	for order := 1; ; order++ {
		couriers, err := nearby(context.Background(), db, quietTable)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("order %d: couriers %v, connections in use: %d of 5\n",
			order, couriers, db.Stats().InUse)
	}
}
