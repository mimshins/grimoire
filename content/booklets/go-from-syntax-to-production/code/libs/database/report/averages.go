//go:build !broken

package main

import (
	"context"
	"database/sql"
	"fmt"
)

func averages(ctx context.Context, db *sql.DB) ([]average, error) {
	rows, err := db.QueryContext(ctx, averagesSQL)
	if err != nil {
		return nil, fmt.Errorf("average tips: %w", err)
	}
	defer rows.Close()

	var all []average
	for rows.Next() {
		var a average
		if err := rows.Scan(&a.courier, &a.cents); err != nil {
			return nil, fmt.Errorf("average tips: %w", err)
		}
		all = append(all, a)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("average tips: %w", err)
	}
	return all, nil
}
