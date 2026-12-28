// Command kitchen serves the screen that hangs in a restaurant's kitchen: sign
// in, see the open orders, sign out. Run it as the role app:
//
//	DATABASE_URL=postgres://app:app@127.0.0.1:5432/delivery go run ./cmd/kitchen
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/tenancy"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const cookieName = "__Host-session"

type server struct{ pool *pgxpool.Pool }

type order struct {
	ID       int64     `json:"id"`
	Status   string    `json:"status"`
	Total    string    `json:"total"`
	PlacedAt time.Time `json:"placed_at"`
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	var protected bool
	if err := pool.QueryRow(ctx, "SELECT row_security_active('delivery.orders')").Scan(&protected); err != nil {
		log.Fatal(err)
	}
	if !protected {
		log.Fatal("this database role bypasses row-level security, refusing to start")
	}

	s := server{pool}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /login", s.login)
	mux.HandleFunc("GET /orders", s.orders)
	mux.HandleFunc("POST /logout", s.logout)

	srv := http.Server{
		Addr:              "127.0.0.1:8019",
		Handler:           http.NewCrossOriginProtection().Handler(mux),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		<-ctx.Done()
		grace, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv.Shutdown(grace)
	}()
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func (s server) login(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	token, err := tenancy.Login(r.Context(), s.pool, r.PostFormValue("email"), r.PostFormValue("password"))
	if err != nil {
		fail(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: token, Path: "/",
		Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})
}

func (s server) orders(w http.ResponseWriter, r *http.Request) {
	var open []order
	err := tenancy.InSession(r.Context(), s.pool, token(r), func(tx pgx.Tx) error {
		rows, err := tx.Query(r.Context(), `
			SELECT id, status, total, placed_at
			FROM orders
			WHERE status IN ('placed', 'preparing')
			ORDER BY placed_at`)
		if err != nil {
			return err
		}
		open, err = pgx.CollectRows(rows, pgx.RowToStructByPos[order])
		return err
	})
	if err != nil {
		fail(w, err)
		return
	}
	for i := range open {
		open[i].PlacedAt = open[i].PlacedAt.UTC()
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(open)
}

func (s server) logout(w http.ResponseWriter, r *http.Request) {
	if err := tenancy.Logout(r.Context(), s.pool, token(r)); err != nil {
		fail(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", Secure: true, HttpOnly: true, MaxAge: -1})
}

func token(r *http.Request) string {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return ""
	}
	return c.Value
}

func fail(w http.ResponseWriter, err error) {
	if errors.Is(err, tenancy.ErrBadLogin) || errors.Is(err, tenancy.ErrNoSession) {
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}
	log.Print(err)
	http.Error(w, "something went wrong", http.StatusInternalServerError)
}
