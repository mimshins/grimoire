// Command two-editors lets Selma and Ruben open the same dish and save it one
// after the other, first without a check and then with documents.Save. What
// matters is that both read before either writes, so one transaction will do.
// It's rolled back at the end.
package main

import (
	"context"
	"fmt"
	"log"
	"slices"

	"delivery/documents"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

const pide = 32865

type save func(ctx context.Context, tx pgx.Tx, old, new *documents.Options) error

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	pool, err := pg.Open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()

	fmt.Println("Write the whole document:")
	if err := race(ctx, pool.Begin, overwrite); err != nil {
		return err
	}
	fmt.Println("\nWrite it if it's still the one you read:")
	return race(ctx, pool.Begin, compareAndSave)
}

func overwrite(ctx context.Context, tx pgx.Tx, _, new *documents.Options) error {
	_, err := tx.Exec(ctx, "UPDATE menu_items SET options = $2 WHERE id = $1", pide, new)
	return err
}

func compareAndSave(ctx context.Context, tx pgx.Tx, old, new *documents.Options) error {
	return documents.Save(ctx, tx, pide, old, new)
}

func race(ctx context.Context, begin func(context.Context) (pgx.Tx, error), save save) error {
	tx, err := begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	seenBySelma, err := documents.Load(ctx, tx, pide)
	if err != nil {
		return err
	}
	seenByRuben, err := documents.Load(ctx, tx, pide)
	if err != nil {
		return err
	}

	report("Ruben adds sesame", save(ctx, tx, seenByRuben, withSesame(*seenByRuben)))
	report("Selma adds peppers", save(ctx, tx, seenBySelma, withPeppers(*seenBySelma)))

	after, err := documents.Load(ctx, tx, pide)
	if err != nil {
		return err
	}
	fmt.Println("  allergens now:    ", after.Allergens)
	return nil
}

func withSesame(o documents.Options) *documents.Options {
	o.Allergens = append(slices.Clone(o.Allergens), "sesame")
	return &o
}

func withPeppers(o documents.Options) *documents.Options {
	peppers := documents.Choice{Name: "vegetables", Pick: "any",
		Of: []documents.Offer{{Name: "peppers", Price: "1.00"}}}
	o.Choices = append(slices.Clone(o.Choices), peppers)
	return &o
}

func report(who string, err error) {
	if err != nil {
		fmt.Printf("  %s: %v\n", who, err)
		return
	}
	fmt.Printf("  %s: saved\n", who)
}
