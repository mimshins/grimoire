//go:build broken

package main

import (
	"context"
	"database/sql"
)

func averages(ctx context.Context, db *sql.DB) ([]average, error) {
	rows, err := db.QueryContext(ctx, averagesSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var all []average
	for rows.Next() {
		var a average
		if err := rows.Scan(&a.courier, &a.cents); err != nil {
			return nil, err
		}
		all = append(all, a)
	}
	return all, nil
}
