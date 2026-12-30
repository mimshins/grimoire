// Command slowaccept accepts an offer while somebody else holds the order, and
// prints the trace of it. It changes nothing in the database.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"time"

	"example.com/libs/database/dburl"
	"example.com/libs/telemetry/spans"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

func main() {
	offer := flag.Int64("offer", 1, "the `id` of an offer")
	hold := flag.Duration("hold", 3*time.Second, "how long the order is held")
	flag.Parse()
	if err := run(context.Background(), dburl.Get(), *offer, *hold); err != nil {
		fmt.Fprintln(os.Stderr, "slowaccept:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, url string, offer int64, hold time.Duration) (err error) {
	printer, err := stdouttrace.New(stdouttrace.WithPrettyPrint())
	if err != nil {
		return err
	}
	tracers := sdktrace.NewTracerProvider(sdktrace.WithBatcher(printer))
	defer func() { err = errors.Join(err, tracers.Shutdown(ctx)) }()

	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return err
	}
	config.ConnConfig.Tracer = spans.Queries{Tracer: tracers.Tracer("pgx")}
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return err
	}
	defer db.Close()

	letGo, err := holdOrder(ctx, url, offer)
	if err != nil {
		return err
	}
	var holding sync.WaitGroup
	defer holding.Wait()
	holding.Go(func() {
		time.Sleep(hold)
		err := letGo()
		if err != nil {
			fmt.Fprintln(os.Stderr, "slowaccept: let go:", err)
		}
	})

	logger := slog.New(spans.WithTrace(slog.NewJSONHandler(os.Stderr, nil)))
	mux := http.NewServeMux()
	mux.HandleFunc("POST /offers/{id}/accept", func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		if err := accept(r.Context(), db, offer); err != nil {
			logger.ErrorContext(r.Context(), "accept", "error", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		logger.InfoContext(r.Context(), "accept", "duration", time.Since(start))
	})
	traced := otelhttp.NewHandler(mux, "", otelhttp.WithTracerProvider(tracers))
	r := httptest.NewRequest("POST", fmt.Sprintf("/offers/%d/accept", offer), nil)
	traced.ServeHTTP(httptest.NewRecorder(), r)
	return nil
}

// holdOrder changes the tip of an order and leaves the transaction open, on a
// connection of its own, until letGo undoes it.
func holdOrder(ctx context.Context, url string, offer int64) (letGo func() error, err error) {
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return nil, err
	}
	if _, err := conn.Exec(ctx, "BEGIN"); err != nil {
		return nil, errors.Join(err, conn.Close(ctx))
	}
	if _, err := conn.Exec(ctx, `UPDATE orders SET tip_minor = tip_minor + 200
		WHERE id = (SELECT order_id FROM offers WHERE id = $1)`, offer); err != nil {
		return nil, errors.Join(err, conn.Close(ctx))
	}
	return func() error { return conn.Close(ctx) }, nil
}

// accept runs the first statements of Accept in the service, and rolls back.
func accept(ctx context.Context, db *pgxpool.Pool, offer int64) (err error) {
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, tx.Rollback(ctx)) }()

	var order int64
	err = tx.QueryRow(ctx, "SELECT order_id FROM offers WHERE id = $1", offer).Scan(&order)
	if err != nil {
		return fmt.Errorf("offer %d: %w", offer, err)
	}
	var status string
	err = tx.QueryRow(ctx,
		"SELECT status FROM orders WHERE id = $1 FOR UPDATE", order).Scan(&status)
	if err != nil {
		return fmt.Errorf("order %d: %w", order, err)
	}
	return nil
}
