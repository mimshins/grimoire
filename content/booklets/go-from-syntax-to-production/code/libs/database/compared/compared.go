// Package compared asks one question with four libraries: who is on duty in a
// zone?
package compared

import (
	"context"
	"time"

	"github.com/jmoiron/sqlx"
	"gorm.io/gorm"
)

// Courier is a row of the couriers table.
type Courier struct {
	ID   int64  `db:"id"`
	Name string `db:"name"`
	Zone string `db:"zone"`
}

// Shift is a row of the shifts table, as GORM likes it.
type Shift struct {
	ID        int64
	CourierID int64
	Courier   Courier
	StartedAt time.Time
	EndedAt   *time.Time
}

// Order is part of a row of the orders table.
type Order struct {
	ID        int64
	FoodMinor int64
	TipMinor  int64
}

// WithSqlx writes the SQL by hand and leaves the scanning to sqlx.
func WithSqlx(ctx context.Context, db *sqlx.DB, zone string) ([]Courier, error) {
	var couriers []Courier
	err := db.SelectContext(ctx, &couriers, `
		SELECT c.id, c.name, c.zone
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL AND c.zone = $1
		ORDER BY c.id`, zone)
	return couriers, err
}

// WithGORM lets GORM write the SQL.
func WithGORM(ctx context.Context, db *gorm.DB, zone string) ([]Shift, error) {
	return gorm.G[Shift](db).
		Joins(clauseCourier, nil).
		Where(`shifts.ended_at IS NULL AND "Courier".zone = ?`, zone).
		Order("courier_id").
		Find(ctx)
}
