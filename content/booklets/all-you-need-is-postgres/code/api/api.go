// Package api serves the delivery platform's HTTP API from the schema api
// (chapter 20). Each endpoint is a route and a query that returns JSON.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

// DB is a pool, a connection, or a transaction.
type DB interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Server answers for one user at a time. User tells who sent a request, and
// returns ErrNoUser when nobody is signed in (chapter 19).
type Server struct {
	DB   DB
	User func(*http.Request) (int64, error)
}

var (
	// ErrNoUser means that a request needs a signed-in user and has none.
	ErrNoUser  = errors.New("sign in first")
	errRequest = errors.New("bad request")
)

// Handler returns the endpoints.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /restaurants/{id}", s.document(`
		SELECT row_to_json(r) FROM api.restaurants AS r WHERE id = $1`, id))
	mux.Handle("GET /restaurants/{id}/menu", s.document(`
		SELECT coalesce(json_agg(m ORDER BY id), '[]')
		FROM api.menu_items AS m WHERE restaurant_id = $1`, id))
	mux.Handle("GET /orders", s.page(`
		SELECT id, placed_at, screen FROM api.order_screens
		WHERE user_id = $1 AND (placed_at, id) < ($2, $3)
		ORDER BY placed_at DESC, id DESC
		LIMIT $4`, s.user))
	mux.Handle("GET /orders/{id}", s.document(`
		SELECT screen FROM api.order_screens
		WHERE id = $1 AND user_id = $2`, id, s.user))
	mux.HandleFunc("POST /orders/{id}/review", s.addReview)
	return mux
}

// An arg takes one parameter of a query from the request.
type arg func(*http.Request) (any, error)

func id(r *http.Request) (any, error) {
	n, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return nil, fmt.Errorf("%w: id must be a number", errRequest)
	}
	return n, nil
}

func (s *Server) user(r *http.Request) (any, error) { return s.User(r) }

func values(r *http.Request, args []arg) ([]any, error) {
	params := make([]any, len(args), len(args)+3)
	for i, arg := range args {
		var err error
		if params[i], err = arg(r); err != nil {
			return nil, err
		}
	}
	return params, nil
}

// document answers with the one JSON value that the query returns.
func (s *Server) document(sql string, args ...arg) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		params, err := values(r, args)
		if err != nil {
			fail(w, r, err)
			return
		}
		s.send(w, r, http.StatusOK, sql, params...)
	}
}

func (s *Server) send(w http.ResponseWriter, r *http.Request, status int, sql string, params ...any) {
	var doc json.RawMessage
	if err := s.DB.QueryRow(r.Context(), sql, params...).Scan(&doc); err != nil {
		fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(doc)
}

const (
	defaultLimit = 20
	maxLimit     = 100
)

// page answers with a list and the cursor of the next page. The query returns
// the id, the time, and the JSON of each row. After args, its parameters are the
// time and the id of the row before the page, and the limit.
func (s *Server) page(sql string, args ...arg) http.HandlerFunc {
	type row struct {
		ID   int64
		At   pgtype.Timestamptz
		JSON json.RawMessage
	}
	return func(w http.ResponseWriter, r *http.Request) {
		params, err := values(r, args)
		if err != nil {
			fail(w, r, err)
			return
		}
		after, err := parseCursor(r.FormValue("after"))
		if err != nil {
			fail(w, r, err)
			return
		}
		limit, err := parseLimit(r.FormValue("limit"))
		if err != nil {
			fail(w, r, err)
			return
		}

		// One row more than the client gets shows whether there is a next page. An
		// error of Query comes back from CollectRows.
		rows, _ := s.DB.Query(r.Context(), sql, append(params, after.At, after.ID, limit+1)...)
		found, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
		if err != nil {
			fail(w, r, err)
			return
		}

		var body struct {
			Data []json.RawMessage `json:"data"`
			Next string            `json:"next,omitempty"`
		}
		if len(found) > limit {
			found = found[:limit]
			last := found[limit-1]
			body.Next = cursor{last.At, last.ID}.String()
		}
		body.Data = make([]json.RawMessage, len(found))
		for i, f := range found {
			body.Data[i] = f.JSON
		}
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(body); err != nil {
			slog.WarnContext(r.Context(), "write response", "error", err)
		}
	}
}

func parseLimit(s string) (int, error) {
	if s == "" {
		return defaultLimit, nil
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < 1 {
		return 0, fmt.Errorf("%w: limit must be a positive number", errRequest)
	}
	return min(n, maxLimit), nil
}

const maxBody = 16 << 10

func (s *Server) addReview(w http.ResponseWriter, r *http.Request) {
	params, err := values(r, []arg{id, s.user})
	if err != nil {
		fail(w, r, err)
		return
	}
	var review struct {
		Rating int32  `json:"rating"`
		Body   string `json:"body"`
	}
	err = json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&review)
	if err != nil {
		fail(w, r, fmt.Errorf("%w: expected a rating and a body", errRequest))
		return
	}
	s.send(w, r, http.StatusCreated, `
		SELECT review FROM api.add_review(order_id => $1, user_id => $2,
			rating => $3, body => $4) AS review WHERE review IS NOT NULL`,
		append(params, review.Rating, review.Body)...)
}

// fail is the only place that turns an error into an answer.
func fail(w http.ResponseWriter, r *http.Request, err error) {
	if r.Context().Err() != nil {
		return // the client has hung up
	}
	status, message := http.StatusInternalServerError, "something went wrong"
	var pgErr *pgconn.PgError
	switch {
	case errors.Is(err, errRequest):
		status, message = http.StatusBadRequest, err.Error()
	case errors.Is(err, ErrNoUser):
		status, message = http.StatusUnauthorized, err.Error()
	case errors.Is(err, pgx.ErrNoRows):
		status, message = http.StatusNotFound, "not found"
	case errors.As(err, &pgErr):
		switch {
		case pgErr.Code == "23505": // unique_violation
			status, message = http.StatusConflict, "already exists"
		case pgErr.Code == "23514", // check_violation
			strings.HasPrefix(pgErr.Code, "22"): // data_exception
			status, message = http.StatusBadRequest, "invalid value"
		case pgErr.Code == "57014": // query_canceled, by statement_timeout
			status, message = http.StatusServiceUnavailable, "took too long"
		}
	}
	if status >= 500 {
		slog.ErrorContext(r.Context(), "request failed", "route", r.Pattern, "error", err)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}
