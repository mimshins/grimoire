// Package vectors finds dishes by what they mean (chapter 14).
package vectors

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

//go:embed hybrid.sql
var hybridSQL string

// DB is a pool, a connection, or a transaction.
type DB interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Model turns a text into a vector. Vectors of different models can't be
// compared, so the name is stored with each of them.
type Model struct {
	Name  string
	Embed func(ctx context.Context, text string) ([]float32, error)
}

// Recorded is a model that only knows the texts in embedded_texts. It stands in
// for a real one, which is a call to a service.
func Recorded(db DB, name string) Model {
	return Model{Name: name, Embed: func(ctx context.Context, text string) ([]float32, error) {
		var vector []float32
		err := db.QueryRow(ctx, `
			SELECT embedding FROM embedded_texts
			WHERE model = $1 AND content = $2`, name, text).Scan(&vector)
		if err != nil {
			return nil, fmt.Errorf("look up recorded embedding of %q: %w", text, err)
		}
		return vector, nil
	}}
}

// JobKind is the queue's name for an embedding that has to be made.
const JobKind = "embed_menu_item"

// QueueStale queues a job for every menu item whose embedding is missing, is of
// another text, or is of another model, unless it has a job already. It finds
// what the trigger on menu_items has missed.
func QueueStale(ctx context.Context, db DB, model string) (int64, error) {
	tag, err := db.Exec(ctx, `
		INSERT INTO jobs (kind, payload)
		SELECT $1, jsonb_build_object('menu_item_id', m.id)
		FROM menu_items AS m
		LEFT JOIN menu_embeddings AS e ON e.menu_item_id = m.id
		WHERE (e.model, e.content)
		  IS DISTINCT FROM ($2, concat_ws(': ', m.name, m.description))
		  AND NOT EXISTS (
			SELECT FROM jobs
			WHERE kind = $1 AND payload = jsonb_build_object('menu_item_id', m.id)
		  )`, JobKind, model)
	if err != nil {
		return 0, fmt.Errorf("queue stale embeddings: %w", err)
	}
	return tag.RowsAffected(), nil
}

// Handler makes the embedding of one menu item. The model runs while no
// transaction is open.
func Handler(db DB, model Model) queue.Handler {
	return func(ctx context.Context, job queue.Job) (queue.Commit, error) {
		var p struct {
			MenuItemID int64 `json:"menu_item_id"`
		}
		if err := json.Unmarshal(job.Payload, &p); err != nil {
			return nil, fmt.Errorf("read payload: %w", err)
		}
		var content string
		err := db.QueryRow(ctx, `
			SELECT concat_ws(': ', name, description)
			FROM menu_items WHERE id = $1`, p.MenuItemID).Scan(&content)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil // the dish is gone, and so is the work
		}
		if err != nil {
			return nil, fmt.Errorf("read menu item %d: %w", p.MenuItemID, err)
		}
		vector, err := model.Embed(ctx, content)
		if err != nil {
			return nil, fmt.Errorf("embed menu item %d: %w", p.MenuItemID, err)
		}
		return func(ctx context.Context, tx pgx.Tx) error {
			tag, err := tx.Exec(ctx, `
				INSERT INTO menu_embeddings (menu_item_id, model, content, embedding)
				SELECT id, $2, $3, $4::real[]::vector
				FROM menu_items
				WHERE id = $1 AND concat_ws(': ', name, description) = $3
				FOR SHARE
				ON CONFLICT (menu_item_id) DO UPDATE
				SET model = EXCLUDED.model, content = EXCLUDED.content,
				    embedding = EXCLUDED.embedding`,
				p.MenuItemID, model.Name, content, vector)
			if err == nil && tag.RowsAffected() == 0 {
				return errors.New("the dish changed while the model ran")
			}
			return err
		}, nil
	}
}

// Dish is a search result. ByWords and ByMeaning are its places in the two
// lists, or nil where it is missing.
type Dish struct {
	ID         int64
	Name       string
	Restaurant string
	ByWords    *int64
	ByMeaning  *int64
}

const patience = 300 * time.Millisecond

func embedInTime(ctx context.Context, model Model, text string) []float32 {
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	vector, err := model.Embed(ctx, text)
	if err != nil {
		slog.WarnContext(ctx, "searching without the model", "error", err)
		return nil
	}
	return vector
}

// Search finds dishes of the given restaurants by words and by meaning, and
// joins the two lists by reciprocal rank fusion. Without an answer from the model
// it searches by words alone.
func Search(ctx context.Context, db DB, model Model, text string, restaurants []int64) ([]Dish, error) {
	vector := embedInTime(ctx, model, text)
	rows, err := db.Query(ctx, hybridSQL, text, vector, restaurants, model.Name)
	if err != nil {
		return nil, fmt.Errorf("search %q: %w", text, err)
	}
	dishes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Dish])
	if err != nil {
		return nil, fmt.Errorf("search %q: %w", text, err)
	}
	return dishes, nil
}
