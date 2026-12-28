// Package search finds dishes by what customers type (chapter 13).
package search

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

//go:embed search.sql
var searchSQL string

//go:embed correct.sql
var correctSQL string

// DB is a pool, a connection, or a transaction.
type DB interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Dishes searches the menus and returns a page of hits with the number of
// matches per cuisine, as JSON. An empty cuisine means all of them. When nothing
// matches, it corrects the unknown words and tries once more. The field "query"
// holds the corrected text only if that search found something.
func Dishes(ctx context.Context, db DB, text, cuisine string,
) (json.RawMessage, error) {
	found, page, err := run(ctx, db, text, cuisine)
	if err != nil || found > 0 {
		return page, err
	}
	var corrected string
	err = db.QueryRow(ctx, correctSQL, text).Scan(&corrected)
	if err != nil {
		return nil, fmt.Errorf("correct %q: %w", text, err)
	}
	retried := page
	if corrected != text {
		found, retried, err = run(ctx, db, corrected, cuisine)
		if err != nil {
			return nil, err
		}
	}
	slog.InfoContext(ctx, "search found nothing",
		"query", text, "corrected", corrected, "found_then", found)
	if found == 0 {
		return page, nil
	}
	return retried, nil
}

func run(ctx context.Context, db DB, text, cuisine string) (found int, page json.RawMessage, err error) {
	if err := db.QueryRow(ctx, searchSQL, text, cuisine).Scan(&found, &page); err != nil {
		return 0, nil, fmt.Errorf("search %q: %w", text, err)
	}
	return found, page, nil
}

const maxBytes = 200

// Handler answers GET /search?q=…&cuisine=….
func Handler(db DB) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /search", func(w http.ResponseWriter, r *http.Request) {
		text, cuisine := strings.TrimSpace(r.FormValue("q")), r.FormValue("cuisine")
		if text == "" || !valid(text) || !valid(cuisine) {
			http.Error(w, "q must be 1 to 200 bytes of text", http.StatusBadRequest)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		page, err := Dishes(ctx, db, text, cuisine)
		if err != nil {
			slog.ErrorContext(ctx, "search failed", "error", err)
			http.Error(w, "search is unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(page)
	})
	return mux
}

// valid rejects what a text parameter of Postgres would refuse.
func valid(s string) bool {
	return len(s) <= maxBytes && utf8.ValidString(s) && !strings.ContainsRune(s, 0)
}
