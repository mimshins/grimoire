package search_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"delivery/pg"
	"delivery/search"
)

func TestBadInputNeverReachesTheDatabase(t *testing.T) {
	for _, query := range []string{"?q=+", "?q=%00pizza", "?q=%ff", "?q=pizza&cuisine=%00"} {
		w := httptest.NewRecorder()
		search.Handler(nil).ServeHTTP(w, httptest.NewRequest("GET", "/search"+query, nil))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d", query, w.Code)
		}
	}
}

func TestDishes(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, "SELECT search FROM menu_items LIMIT 0"); err != nil {
		t.Skip(err)
	}

	for _, tc := range []struct {
		text, cuisine string
		query, first  string
		hits, italian int
	}{
		{"margherita", "", "margherita", "[[Margherita]] pizza", 20, 400},
		{"margerita", "", "margherita", "[[Margherita]] pizza", 20, 400},
		{"margherita", "turkish", "margherita", "", 0, 400},
		{"chiken curry -coconutt", "", "chicken curry -coconut", "[[Chicken]] katsu [[curry]]", 20, 0},
		{`"garlik naan"`, "", `"garlic naan"`, "[[Garlic]] [[naan]]", 20, 0},
		{"margerita on thin crust", "", "margherita on thin crust", "[[Margherita]] pizza", 20, 400},
		{"margerita with beens", "", "margerita with beens", "", 0, 0},
		{"pizza without cheese", "", "pizza without cheese", "", 0, 0},
		{"eggplant", "", "eggplant", "", 0, 0},
		{"the", "", "the", "", 0, 0},
		{`" & ! (`, "", `" & ! (`, "", 0, 0},
	} {
		t.Run(tc.text+"/"+tc.cuisine, func(t *testing.T) {
			page, err := search.Dishes(ctx, pool, tc.text, tc.cuisine)
			if err != nil {
				t.Fatal(err)
			}
			var got struct {
				Query    string
				Cuisines map[string]int
				Hits     []struct{ Name string }
			}
			if err := json.Unmarshal(page, &got); err != nil {
				t.Fatal(err)
			}
			if got.Query != tc.query || len(got.Hits) != tc.hits || got.Cuisines["italian"] != tc.italian {
				t.Fatalf("query %q, %d hits, cuisines %v", got.Query, len(got.Hits), got.Cuisines)
			}
			if tc.hits > 0 && got.Hits[0].Name != tc.first {
				t.Errorf("first hit %q, want %q", got.Hits[0].Name, tc.first)
			}
		})
	}
}
