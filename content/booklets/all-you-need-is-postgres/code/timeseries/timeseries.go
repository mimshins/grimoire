// Package timeseries runs the upkeep of the courier positions (chapter 16).
package timeseries

import (
	"context"

	"delivery/queue"
	"delivery/scheduler"

	"github.com/jackc/pgx/v5"
)

// Handlers does the jobs of the three schedules in schedules.sql.
var Handlers = map[string]queue.Handler{
	"roll_up_positions": scheduler.Handler(func(context.Context, scheduler.Run) (queue.Commit, error) {
		return func(ctx context.Context, tx pgx.Tx) error {
			_, err := tx.Exec(ctx, "SELECT roll_up_positions()")
			return err
		}, nil
	}),
	"prepare_position_weeks": atDueTime("SELECT prepare_position_weeks($1)"),
	"forget_position_weeks":  atDueTime("SELECT forget_position_weeks($1)"),
}

// atDueTime runs a statement with the time the run was due, not the time it is.
func atDueTime(sql string) queue.Handler {
	return scheduler.Handler(func(_ context.Context, run scheduler.Run) (queue.Commit, error) {
		return func(ctx context.Context, tx pgx.Tx) error {
			_, err := tx.Exec(ctx, sql, run.DueAt)
			return err
		}, nil
	})
}
