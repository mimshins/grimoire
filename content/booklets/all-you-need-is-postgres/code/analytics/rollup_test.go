package analytics

import (
	"context"
	"strconv"
	"testing"

	"delivery/bus"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

// One order, in the order things go wrong: paid, delivered to us a day late,
// refunded, and then the whole log again from the start.
func TestDailySalesFollowsTheOrdersAndNotTheEvents(t *testing.T) {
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

	var order int64
	err = tx.QueryRow(ctx, `
		INSERT INTO orders (user_id, restaurant_id, status, delivery_fee, total, placed_at)
		VALUES (1, 1, 'delivered', 2, 30, '2020-02-01 23:59:58+00')
		RETURNING id`).Scan(&order)
	if err != nil {
		t.Skip(err)
	}
	pay := func(kind, status string, amount int, at string) {
		t.Helper()
		if _, err := tx.Exec(ctx, `
			INSERT INTO payments (order_id, kind, status, amount, created_at)
			VALUES ($1, $2, $3, $4, $5::text::timestamptz)`, order, kind, status, amount, at); err != nil {
			t.Fatal(err)
		}
	}
	event := bus.Event{Topic: "payment.succeeded", Key: strconv.FormatInt(order, 10)}
	expect := func(events []bus.Event, want string) {
		t.Helper()
		if err := refresh(ctx, tx, events); err != nil {
			t.Fatal(err)
		}
		rows, _ := tx.Query(ctx, `
			SELECT concat_ws(' ', day, orders, gross, refunds, net) FROM daily_sales
			WHERE restaurant_id = 1 AND day BETWEEN '2020-01-01' AND '2020-12-31'`)
		got, err := pgx.CollectExactlyOneRow(rows, pgx.RowTo[string])
		if err != nil || got != want {
			t.Fatalf("got %q, want %q, error %v", got, want, err)
		}
	}

	pay("charge", "failed", 30, "2020-02-01 23:59:59+00")
	pay("charge", "succeeded", 30, "2020-02-02 00:00:04+00")
	expect([]bus.Event{event}, "2020-02-01 1 30.00 0.00 30.00")
	pay("refund", "succeeded", 12, "2020-02-05 10:00:00+00")
	expect([]bus.Event{event}, "2020-02-01 1 30.00 12.00 18.00")
	expect([]bus.Event{event, event, event}, "2020-02-01 1 30.00 12.00 18.00")
}
