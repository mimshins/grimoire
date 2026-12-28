package documents_test

import (
	"context"
	"errors"
	"testing"

	"delivery/documents"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

func begin(t *testing.T) (context.Context, pgx.Tx) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tx.Rollback(ctx) })
	if _, err := tx.Exec(ctx, "SELECT options FROM menu_items LIMIT 0"); err != nil {
		t.Skip(err)
	}
	return ctx, tx
}

func store(t *testing.T, ctx context.Context, tx pgx.Tx, options any) {
	_, err := tx.Exec(ctx, "UPDATE menu_items SET options = $1 WHERE id = 32865", options)
	if err != nil {
		t.Fatal(err)
	}
}

// If a document doesn't survive the trip through Go unchanged, every Save of it
// reports a change that nobody made.
func TestSaveAcceptsWhatLoadReturned(t *testing.T) {
	ctx, tx := begin(t)
	for name, options := range map[string]any{
		"unknown":     nil,
		"minimal":     `{"allergens": []}`,
		"empty lists": `{"allergens": [], "diet": [], "choices": []}`,
		"zeros": `{"allergens": ["egg"], "spice": 0, "choices":
			[{"name": "extras", "pick": "any", "of": [{"name": "egg", "price": 0.00}]}]}`,
		"money": `{"allergens": ["egg"], "choices":
			[{"name": "extras", "pick": "any", "of": [{"name": "egg", "price": 1.10}]}]}`,
	} {
		t.Run(name, func(t *testing.T) {
			store(t, ctx, tx, options)
			old, err := documents.Load(ctx, tx, 32865)
			if err != nil {
				t.Fatal(err)
			}
			if err := documents.Save(ctx, tx, 32865, old, old); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestSaveRefusesAStaleDocument(t *testing.T) {
	ctx, tx := begin(t)
	store(t, ctx, tx, `{"allergens": ["milk"]}`)
	old, err := documents.Load(ctx, tx, 32865)
	if err != nil {
		t.Fatal(err)
	}
	store(t, ctx, tx, `{"allergens": ["milk", "sesame"]}`)
	err = documents.Save(ctx, tx, 32865, old, &documents.Options{Allergens: []string{}})
	if !errors.Is(err, documents.ErrChanged) {
		t.Fatalf("got %v, want ErrChanged", err)
	}
}
