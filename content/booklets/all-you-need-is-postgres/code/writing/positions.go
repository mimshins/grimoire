package writing

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// Position is where a courier was at one moment.
type Position struct {
	CourierID           int64
	RecordedAt          time.Time
	Latitude, Longitude float64
}

const insertPosition = `
	INSERT INTO courier_positions (courier_id, recorded_at, latitude, longitude)
	VALUES ($1, $2, $3, $4)`

// InsertOneByOne waits for an answer after every row.
func InsertOneByOne(ctx context.Context, tx pgx.Tx, ps []Position) error {
	for _, p := range ps {
		_, err := tx.Exec(ctx, insertPosition,
			p.CourierID, p.RecordedAt, p.Latitude, p.Longitude)
		if err != nil {
			return fmt.Errorf("insert position: %w", err)
		}
	}
	return nil
}

// InsertBatch sends the same statements without waiting in between.
func InsertBatch(ctx context.Context, tx pgx.Tx, ps []Position) error {
	var batch pgx.Batch
	for _, p := range ps {
		batch.Queue(insertPosition,
			p.CourierID, p.RecordedAt, p.Latitude, p.Longitude)
	}
	if err := tx.SendBatch(ctx, &batch).Close(); err != nil {
		return fmt.Errorf("insert positions: %w", err)
	}
	return nil
}

// Copy streams the rows with the COPY protocol. One bad row fails them all.
func Copy(ctx context.Context, tx pgx.Tx, ps []Position) error {
	return copyInto(ctx, tx, "courier_positions", ps)
}

// StorePositions is Copy for a phone that may send the same rows again. Its
// staging table lives until the commit, so call it once per transaction.
func StorePositions(ctx context.Context, tx pgx.Tx, ps []Position) (int64, error) {
	_, err := tx.Exec(ctx, `
		CREATE TEMP TABLE incoming (LIKE courier_positions) ON COMMIT DROP`)
	if err != nil {
		return 0, fmt.Errorf("create staging table: %w", err)
	}
	if err := copyInto(ctx, tx, "incoming", ps); err != nil {
		return 0, err
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO courier_positions
			(courier_id, recorded_at, latitude, longitude)
		SELECT courier_id, recorded_at, latitude, longitude FROM incoming
		ON CONFLICT (courier_id, recorded_at) DO NOTHING`)
	if err != nil {
		return 0, fmt.Errorf("store positions: %w", err)
	}
	return tag.RowsAffected(), nil
}

func copyInto(ctx context.Context, tx pgx.Tx, table string, ps []Position) error {
	_, err := tx.CopyFrom(ctx, pgx.Identifier{table},
		[]string{"courier_id", "recorded_at", "latitude", "longitude"},
		pgx.CopyFromSlice(len(ps), func(i int) ([]any, error) {
			p := ps[i]
			return []any{p.CourierID, p.RecordedAt, p.Latitude, p.Longitude}, nil
		}))
	if err != nil {
		return fmt.Errorf("copy positions into %s: %w", table, err)
	}
	return nil
}
