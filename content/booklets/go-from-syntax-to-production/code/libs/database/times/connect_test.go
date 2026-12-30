//go:build integration

package times

import (
	"context"
	"log"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5"
)

func connect() (context.Context, *pgx.Conn) {
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	return ctx, conn
}
