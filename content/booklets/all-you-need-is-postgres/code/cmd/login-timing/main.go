// Command login-timing tries wrong passwords for an email that has an account
// and for one that has none, and prints the median time of the answer. Run it as
// the role app, with the email of a real account.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"slices"
	"time"

	"delivery/pg"
	"delivery/tenancy"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const tries = 101

type login func(ctx context.Context, pool *pgxpool.Pool, email, password string) (string, error)

// earlyReturn is the login that most people write first.
func earlyReturn(ctx context.Context, pool *pgxpool.Pool, email, password string) (string, error) {
	var hash string
	err := pool.QueryRow(ctx, "SELECT password_hash FROM find_credential($1)", email).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", tenancy.ErrBadLogin
	}
	if err != nil {
		return "", err
	}
	if ok, err := tenancy.VerifyPassword(ctx, password, hash); err != nil || !ok {
		return "", errors.Join(tenancy.ErrBadLogin, err)
	}
	return "", errors.New("the password was right, choose a worse one")
}

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: login-timing <email of an account>")
	}
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	for _, l := range []struct {
		name string
		f    login
	}{{"early return", earlyReturn}, {"tenancy.Login", tenancy.Login}} {
		fmt.Printf("%-14s account %8v   no account %8v\n", l.name,
			median(ctx, pool, l.f, os.Args[1]), median(ctx, pool, l.f, "nobody@example.com"))
	}
}

func median(ctx context.Context, pool *pgxpool.Pool, f login, email string) time.Duration {
	times := make([]time.Duration, tries)
	for i := range times {
		start := time.Now()
		if _, err := f(ctx, pool, email, "not the password"); !errors.Is(err, tenancy.ErrBadLogin) {
			log.Fatal(err)
		}
		times[i] = time.Since(start)
	}
	slices.Sort(times)
	return times[tries/2].Round(10 * time.Microsecond)
}
