package vectors_test

import (
	"context"
	"errors"
	"testing"

	"delivery/pg"
	"delivery/queue"
	"delivery/vectors"

	"github.com/jackc/pgx/v5"
)

// A dish that changes while the model runs must not get the old text's vector.
func TestHandlerIgnoresTextThatChangedMeanwhile(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	rename := func(name string) {
		if _, err := tx.Exec(ctx, `UPDATE menu_items SET name = $1 WHERE id = 1`, name); err != nil {
			t.Fatal(err)
		}
	}
	embedded := func() (content string) {
		if err := tx.QueryRow(ctx, `
			SELECT split_part(content, ':', 1) FROM menu_embeddings
			WHERE menu_item_id = 1`).Scan(&content); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			t.Fatal(err)
		}
		return content
	}
	run := func(during func()) error {
		model := vectors.Model{Name: "test", Embed: func(context.Context, string) ([]float32, error) {
			during()
			return append(make([]float32, 383), 1), nil
		}}
		commit, err := vectors.Handler(tx, model)(ctx, queue.Job{Payload: []byte(`{"menu_item_id": 1}`)})
		if err != nil {
			t.Fatal(err)
		}
		return commit(ctx, tx)
	}

	before := embedded()
	rename("First")
	if err := run(func() { rename("Second") }); err == nil {
		t.Error("the job is done, although the dish has changed")
	}
	if got := embedded(); got != before {
		t.Errorf("stored the vector of %q, although the dish had changed", got)
	}
	if err := run(func() {}); err != nil {
		t.Fatal(err)
	}
	if got := embedded(); got != "Second" {
		t.Errorf("stored the vector of %q, want Second", got)
	}
}

func TestOnlyANewTextQueuesAJob(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	var before, afterPrice, afterText int
	for _, step := range []struct {
		change string
		count  *int
	}{
		{"SELECT", &before},
		{"UPDATE menu_items SET price = price + 1 WHERE id = 1", &afterPrice},
		{"UPDATE menu_items SET description = 'New' WHERE id = 1", &afterText},
	} {
		if _, err := tx.Exec(ctx, step.change); err != nil {
			t.Fatal(err)
		}
		if err := tx.QueryRow(ctx, "SELECT count(*) FROM jobs WHERE kind = $1",
			vectors.JobKind).Scan(step.count); err != nil {
			t.Fatal(err)
		}
	}
	if afterPrice != before || afterText != before+1 {
		t.Errorf("%d jobs, %d after a new price, %d after a new text", before, afterPrice, afterText)
	}
}

func TestSearchWorksWithoutTheModel(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()

	broken := vectors.Model{Embed: func(context.Context, string) ([]float32, error) {
		return nil, errors.New("model is down")
	}}
	dishes, err := vectors.Search(ctx, pool, broken, "saffron", []int64{1, 2, 3, 4, 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(dishes) != 1 || dishes[0].Name != "Lamb biryani" {
		t.Errorf("found %+v, want the biryani alone", dishes)
	}
}
