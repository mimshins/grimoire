// Command uncertain pays a bonus through a network that breaks at the worst
// moment: after Postgres has committed and before the answer arrives. Then it
// tries again with the same key.
package main

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"net"
	"net/url"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pay records a bonus under a key that the caller chose. The same key pays only
// once, however often it is sent.
func pay(ctx context.Context, db *pgxpool.Pool, key string, courier, minor int64) error {
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			INSERT INTO uncertain_bonuses (key, courier_id, minor)
			VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING`, key, courier, minor)
		return err
	})
}

func main() {
	if err := run(context.Background(), dburl.Get()); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context, direct string) error {
	db, err := pgxpool.New(ctx, direct)
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Exec(ctx, `
		DROP TABLE IF EXISTS uncertain_bonuses;
		CREATE TABLE uncertain_bonuses (
			key text PRIMARY KEY, courier_id bigint NOT NULL, minor bigint NOT NULL
		)`)
	if err != nil {
		return err
	}
	defer func() { _, _ = db.Exec(ctx, "DROP TABLE uncertain_bonuses") }()

	broken, err := breaking(direct)
	if err != nil {
		return err
	}
	shaky, err := pgxpool.New(ctx, broken)
	if err != nil {
		return err
	}
	defer shaky.Close()

	const key = "2026-12-18/212"
	fmt.Println("first try: ", pay(ctx, shaky, key, 212, 50_00))
	if err := report(ctx, db); err != nil {
		return err
	}
	fmt.Println("second try:", pay(ctx, db, key, 212, 50_00))
	return report(ctx, db)
}

func report(ctx context.Context, db *pgxpool.Pool) error {
	var paid int64
	err := db.QueryRow(ctx,
		"SELECT coalesce(sum(minor), 0)::bigint FROM uncertain_bonuses").Scan(&paid)
	if err != nil {
		return err
	}
	fmt.Println("paid:      ", paid, "cents")
	return nil
}

// breaking starts a proxy in front of the database, and returns a URL that goes
// through it. The proxy hangs up instead of passing on the answer to a commit.
func breaking(database string) (string, error) {
	u, err := url.Parse(database)
	if err != nil {
		return "", err
	}
	target := u.Host
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	go func() {
		for {
			client, err := listener.Accept()
			if err != nil {
				return
			}
			go forward(client, target)
		}
	}()
	u.Host = listener.Addr().String()
	query := u.Query()
	query.Set("sslmode", "disable") // the proxy has to read along
	u.RawQuery = query.Encode()
	return u.String(), nil
}

func forward(client net.Conn, target string) {
	defer client.Close()
	server, err := net.Dial("tcp", target)
	if err != nil {
		return
	}
	defer server.Close()
	// pgx sends one message and waits for its answer, so taking turns works.
	buf := make([]byte, 1<<16)
	committing := make(chan bool, 1)
	go func() {
		in := make([]byte, 1<<16)
		for {
			n, err := client.Read(in)
			if err != nil {
				server.Close()
				return
			}
			if bytes.Contains(in[:n], []byte("commit\x00")) {
				committing <- true
			}
			if _, err := server.Write(in[:n]); err != nil {
				return
			}
		}
	}()
	for {
		n, err := server.Read(buf)
		if err != nil {
			return
		}
		select {
		case <-committing:
			return // Postgres has answered, and nobody will hear it
		default:
		}
		if _, err := client.Write(buf[:n]); err != nil {
			return
		}
	}
}
