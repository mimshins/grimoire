// Package documents reads and writes the options of a dish.
package documents

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Options is the document in menu_items.options. A nil slice or pointer is a
// key that isn't there, and an empty slice is an empty list.
type Options struct {
	Allergens []string `json:"allergens"`
	Diet      []string `json:"diet,omitzero"`
	Spice     *int16   `json:"spice,omitzero"`
	Choices   []Choice `json:"choices,omitzero"`
}

// Choice is one question to the customer. Pick is "one" or "any".
type Choice struct {
	Name string  `json:"name"`
	Pick string  `json:"pick"`
	Of   []Offer `json:"of"`
}

// Offer is one answer. Price is what it adds, as a decimal number.
type Offer struct {
	Name  string      `json:"name"`
	Price json.Number `json:"price,omitzero"`
}

// DB is a pool, a connection, or a transaction.
type DB interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// ErrChanged means that the options are no longer the ones that were read.
var ErrChanged = errors.New("the options changed since they were read")

// Load returns the options of a dish, or nil if nobody has filled them in.
func Load(ctx context.Context, db DB, item int64) (*Options, error) {
	var options *Options
	err := db.QueryRow(ctx,
		"SELECT options FROM menu_items WHERE id = $1", item).Scan(&options)
	if err != nil {
		return nil, fmt.Errorf("load options of dish %d: %w", item, err)
	}
	return options, nil
}

// Save replaces the options of a dish if they are still equal to old. It also
// returns ErrChanged when the stored document has a key that Options doesn't
// know, because old can't be equal to it then.
func Save(ctx context.Context, db DB, item int64, old, new *Options) error {
	tag, err := db.Exec(ctx, `
		UPDATE menu_items SET options = $3
		WHERE id = $1 AND options IS NOT DISTINCT FROM $2`, item, old, new)
	if err != nil {
		return fmt.Errorf("save options of dish %d: %w", item, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrChanged
	}
	return nil
}
