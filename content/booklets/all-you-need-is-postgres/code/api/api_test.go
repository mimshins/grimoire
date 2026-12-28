package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"delivery/api"
	"delivery/pg"
)

const bram, office = 14571, 1

func call(t *testing.T, user int64, method, path, body string, out any) int {
	t.Helper()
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

	server := &api.Server{DB: tx, User: func(*http.Request) (int64, error) {
		if user == 0 {
			return 0, api.ErrNoUser
		}
		return user, nil
	}}
	w := httptest.NewRecorder()
	server.Handler().ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	if out != nil {
		if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
			t.Fatalf("%s: %v in %q", path, err, w.Body)
		}
	}
	return w.Code
}

type page struct {
	Data []struct{ ID int64 }
	Next string
}

func TestPagesJoinWithoutGapsOrRepeats(t *testing.T) {
	var all page
	call(t, bram, "GET", "/orders", "", &all)
	if len(all.Data) == 0 || all.Next != "" {
		t.Fatalf("%d orders, next %q", len(all.Data), all.Next)
	}

	var paged page
	for after := ""; ; {
		var p page
		call(t, bram, "GET", "/orders?limit=4&after="+after, "", &p)
		paged.Data = append(paged.Data, p.Data...)
		if after = p.Next; after == "" {
			break
		}
	}
	if !slices.Equal(all.Data, paged.Data) {
		t.Errorf("at once %v, in pages %v", all.Data, paged.Data)
	}
}

func TestPageSizeHasACeiling(t *testing.T) {
	var p page
	call(t, office, "GET", "/orders?limit=100000", "", &p)
	if len(p.Data) != 100 || p.Next == "" {
		t.Errorf("%d orders, next %q", len(p.Data), p.Next)
	}
}

func TestStatusCodes(t *testing.T) {
	for _, c := range []struct {
		user         int64
		method, path string
		body         string
		want         int
	}{
		{bram, "GET", "/orders/999963", "", 200},
		{office, "GET", "/orders/999963", "", 404},
		{0, "GET", "/orders/999963", "", 401},
		{0, "GET", "/restaurants/1644/menu", "", 200},
		{bram, "GET", "/orders/abc", "", 400},
		{bram, "GET", "/orders?limit=0", "", 400},
		{bram, "GET", "/orders?after=bm90IGEgY3Vyc29y", "", 400},
		{bram, "POST", "/orders/999963/review", `{"rating": 5}`, 404}, // not delivered yet
		{bram, "POST", "/orders/963888/review", `{"rating": 5}`, 201},
		{bram, "POST", "/orders/963888/review", `{"rating": 6}`, 400},
		{bram, "POST", "/orders/963888/review", `{"rating": 5, "body": "\u0000"}`, 400},
		{office, "POST", "/orders/963888/review", `{"rating": 1}`, 404},
	} {
		if got := call(t, c.user, c.method, c.path, c.body, nil); got != c.want {
			t.Errorf("user %d %s %s %s: %d, want %d", c.user, c.method, c.path, c.body, got, c.want)
		}
	}
}

// Every route under /orders belongs in this test. A query without its user_id
// shows up here and nowhere else.
func TestStrangersSeeNoOrders(t *testing.T) {
	const stranger = -1
	var p page
	if call(t, stranger, "GET", "/orders", "", &p); len(p.Data) != 0 {
		t.Errorf("/orders shows a stranger %d orders", len(p.Data))
	}
	for path, method := range map[string]string{
		"/orders/999963":        "GET",
		"/orders/963888/review": "POST",
	} {
		if got := call(t, stranger, method, path, `{"rating": 1}`, nil); got != 404 {
			t.Errorf("%s %s answers a stranger with %d", method, path, got)
		}
	}
}
