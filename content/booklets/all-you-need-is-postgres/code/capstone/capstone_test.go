package capstone_test

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"delivery/capstone"
	"delivery/pg"

	"github.com/jackc/pgx/v5/pgxpool"
)

// A phone that got no answer sends its order again. That must be one order, with
// one payment, one job, and its two events.
func TestCheckoutTwiceIsOneOrder(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	token := rand.Text()
	hash := sha256.Sum256([]byte(token))
	if _, err := pool.Exec(ctx, "INSERT INTO customer_sessions (token_hash, user_id) VALUES ($1, 2)", hash[:]); err != nil {
		t.Skip(err)
	}
	t.Cleanup(func() {
		_, err := pool.Exec(ctx, `
			WITH o AS (DELETE FROM orders WHERE user_id = 2 AND placed_at = ANY (
				SELECT created_at FROM idempotency_keys WHERE key LIKE 'customer-2/%') RETURNING id),
			i AS (DELETE FROM order_items WHERE order_id IN (SELECT id FROM o)),
			p AS (DELETE FROM payments WHERE order_id IN (SELECT id FROM o)),
			j AS (DELETE FROM jobs WHERE payload ->> 'order_id' IN (SELECT id::text FROM o)),
			e AS (DELETE FROM events WHERE key IN (SELECT id::text FROM o)),
			k AS (DELETE FROM idempotency_keys WHERE key LIKE 'customer-2/%')
			DELETE FROM customer_sessions WHERE token_hash = $1`, hash[:])
		if err != nil {
			t.Error(err)
		}
	})
	handler := (&capstone.Server{Pool: pool, Reader: pool, Staff: pool, Limits: pool}).Handler()
	send := func(key, cookie, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/orders", strings.NewReader(body))
		r.Header.Set("Idempotency-Key", key)
		r.AddCookie(&http.Cookie{Name: "__Host-customer", Value: cookie})
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}

	const before = `
		SELECT (SELECT count(*) FROM orders WHERE user_id = 2),
		       (SELECT count(*) FROM payments WHERE order_id IN (SELECT id FROM orders WHERE user_id = 2)),
		       (SELECT count(*) FROM events WHERE payload ->> 'user_id' = '2')`
	var a, b [3]int
	if err := pool.QueryRow(ctx, before).Scan(&a[0], &a[1], &a[2]); err != nil {
		t.Fatal(err)
	}
	key, body := rand.Text(), `{"restaurant_id": 1644, "dishes": [32872]}`
	first, second := send(key, token, body), send(key, token, body)
	if first.Code != 200 || first.Body.String() != second.Body.String() {
		t.Fatalf("got %d %q, then %q", first.Code, first.Body, second.Body)
	}
	if err := pool.QueryRow(ctx, before).Scan(&b[0], &b[1], &b[2]); err != nil {
		t.Fatal(err)
	}
	if b != [3]int{a[0] + 1, a[1] + 1, a[2] + 2} {
		t.Fatalf("from %v to %v", a, b)
	}

	for name, c := range map[string]struct {
		key, cookie, body string
		want              int
	}{
		"no session":           {rand.Text(), "nobody", body, 401},
		"a dish of a neighbor": {rand.Text(), token, `{"restaurant_id": 1644, "dishes": [1]}`, 400},
		"an empty basket":      {rand.Text(), token, `{"restaurant_id": 1644, "dishes": []}`, 400},
		"another basket":       {key, token, `{"restaurant_id": 1644, "dishes": [32871]}`, 409},
	} {
		if w := send(c.key, c.cookie, c.body); w.Code != c.want {
			t.Errorf("%s: got %d, want %d", name, w.Code, c.want)
		}
	}
}

// A new cookie for each request must not mean a new allowance for each request.
func TestMadeUpCookiesShareTheAddress(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "SELECT FROM customer_sessions, rate_buckets LIMIT 0"); err != nil {
		t.Skip(err)
	}
	const address = "198.51.100.7"
	t.Cleanup(func() { pool.Exec(ctx, "DELETE FROM rate_buckets WHERE key = $1", "address:"+address) })

	handler := (&capstone.Server{Pool: pool, Reader: pool, Staff: pool, Limits: pool}).Handler()
	refused := 0
	for range 60 {
		r := httptest.NewRequest("GET", "/orders/1", nil)
		r.RemoteAddr = address + ":4711"
		r.AddCookie(&http.Cookie{Name: "__Host-customer", Value: rand.Text()})
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code == http.StatusTooManyRequests {
			refused++
		}
	}
	if refused == 0 {
		t.Error("60 requests with made-up cookies, and none was refused")
	}
}

// NaN passes every CHECK (price > 0), so it has to stop before the database. No
// database is needed here: a good price gets as far as the dead connection.
func TestPriceIsMoney(t *testing.T) {
	dead, err := pgxpool.New(context.Background(), "postgres://nobody@127.0.0.1:1/none")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(dead.Close)
	handler := (&capstone.Server{Pool: dead, Reader: dead, Staff: dead, Limits: dead}).Handler()
	for price, want := range map[string]int{
		"NaN": 400, "abc": 400, "-1": 400, "0": 400, "0.00": 400, "9.505": 400, "": 400, "8.00": 500, "10": 500,
	} {
		r := httptest.NewRequest("PUT", "/dishes/32878/price?price="+price, nil)
		r.AddCookie(&http.Cookie{Name: "__Host-session", Value: "x"})
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Errorf("price %q: got %d, want %d", price, w.Code, want)
		}
	}
}
