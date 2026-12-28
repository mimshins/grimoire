package indexes

import (
	"context"
	"encoding/json"
	"os"
	"testing"

	"delivery/pg"

	"github.com/jackc/pgx/v5/pgxpool"
)

func open(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := pg.Open(context.Background())
	if err != nil && os.Getenv("DATABASE_URL") == "" {
		t.Skip(err)
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// pages runs a query and returns how many pages its plan touched.
func pages(t *testing.T, pool *pgxpool.Pool, query string, args ...any) int {
	t.Helper()
	var out []byte
	err := pool.QueryRow(context.Background(),
		"EXPLAIN (ANALYZE, FORMAT JSON) "+query, args...).Scan(&out)
	if err != nil {
		t.Fatal(err)
	}
	var plans []struct {
		Plan struct {
			Hit  int `json:"Shared Hit Blocks"`
			Read int `json:"Shared Read Blocks"`
		}
	}
	if err := json.Unmarshal(out, &plans); err != nil {
		t.Fatal(err)
	}
	return plans[0].Plan.Hit + plans[0].Plan.Read
}

func TestHistoryStaysCheap(t *testing.T) {
	pool := open(t)
	const budget = 150
	for _, userID := range []int64{1, 14571} {
		got := pages(t, pool, historyPage, historyArgs(userID, nil)...) +
			pages(t, pool, historyCount, userID)
		t.Logf("user %d: %d pages", userID, got)
		if got > budget {
			t.Errorf("user %d: %d pages, budget is %d", userID, got, budget)
		}
	}
}

func TestHistoryPagesJoinUp(t *testing.T) {
	ctx, pool := context.Background(), open(t)
	var total int64
	if err := pool.QueryRow(ctx, historyCount, 50).Scan(&total); err != nil {
		t.Fatal(err)
	}
	var last *Entry
	for want := total; want > 0; {
		page, err := History(ctx, pool, 50, last)
		if err != nil {
			t.Fatal(err)
		}
		if len(page) == 0 {
			t.Fatalf("history ended at order number %d", want)
		}
		for i := range page {
			e := &page[i]
			if e.Number != want {
				t.Fatalf("order %d has number %d, want %d", e.ID, e.Number, want)
			}
			if last != nil && e.PlacedAt.After(last.PlacedAt) {
				t.Fatalf("order %d is newer than order %d before it", e.ID, last.ID)
			}
			last, want = e, want-1
		}
	}
}
