package audit_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"delivery/audit"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const dish = 32872

func setup(t *testing.T) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "SELECT FROM audit_log LIMIT 0"); err != nil {
		t.Skip(err)
	}
	return ctx, pool
}

func raise(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, "UPDATE menu_items SET price = price + 1 WHERE id = $1", dish)
	return err
}

func lastActor(t *testing.T, ctx context.Context, tx pgx.Tx) (actor *string) {
	err := tx.QueryRow(ctx, `
		SELECT actor FROM audit_log
		WHERE table_name = 'menu_items' AND row_id = $1
		ORDER BY changed_at DESC, id DESC LIMIT 1`, dish).Scan(&actor)
	if err != nil {
		t.Fatal(err)
	}
	return actor
}

func TestWriteWithoutActorIsRefused(t *testing.T) {
	ran := false
	err := audit.InTx(context.Background(), nil, pgx.TxOptions{}, func(pgx.Tx) error {
		ran = true
		return nil
	})
	if !errors.Is(err, audit.ErrNoActor) || ran {
		t.Fatalf("err = %v, ran = %v", err, ran)
	}
}

func TestWholeLogBelongsToAuditOwner(t *testing.T) {
	ctx, pool := setup(t)
	var strangers int
	err := pool.QueryRow(ctx, `
		SELECT count(*)
		FROM pg_partition_tree('audit_log')
		JOIN pg_class AS c ON c.oid = relid
		WHERE c.relowner <> 'audit_owner'::regrole`).Scan(&strangers)
	if err != nil {
		t.Fatal(err)
	}
	if strangers > 0 {
		t.Errorf("%d tables of the log have another owner, who can edit them", strangers)
	}
}

// Whoever adds a column to users has to decide here whether the log keeps it.
func TestLogKeepsOnlyKnownColumnsOfUsers(t *testing.T) {
	ctx, pool := setup(t)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	var kept []string
	if _, err := tx.Exec(ctx, "DELETE FROM audit_log WHERE table_name = 'users'"); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE users SET full_name = full_name || '?'
		WHERE id = (SELECT min(id) FROM users)`); err != nil {
		t.Fatal(err)
	}
	err = tx.QueryRow(ctx, `
		SELECT array_agg(k ORDER BY k)
		FROM audit_log, jsonb_object_keys(old_row) AS k
		WHERE table_name = 'users'`).Scan(&kept)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"created_at", "id"}; !slices.Equal(kept, want) {
		t.Errorf("the log keeps %v of users, want %v", kept, want)
	}
}

func TestActorEndsWithItsTransaction(t *testing.T) {
	ctx, pool := setup(t)
	cfg := pool.Config()
	cfg.MaxConns = 1 // both transactions get the same connection
	one, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer one.Close()

	undo := errors.New("undo")
	named := audit.WithActor(ctx, audit.Actor{Name: "support:ruben", RequestID: "r1"})
	err = audit.InTx(named, one, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if err := raise(ctx, tx); err != nil {
			return err
		}
		if a := lastActor(t, ctx, tx); a == nil || *a != "support:ruben" {
			t.Errorf("first actor = %v", a)
		}
		return undo
	})
	if !errors.Is(err, undo) {
		t.Fatal(err)
	}
	err = pg.InTx(ctx, one, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if err := raise(ctx, tx); err != nil {
			return err
		}
		if a := lastActor(t, ctx, tx); a != nil {
			t.Errorf("the next transaction still acts as %s", *a)
		}
		return undo
	})
	if !errors.Is(err, undo) {
		t.Fatal(err)
	}
}
