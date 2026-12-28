package tenancy

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrBadLogin  = errors.New("wrong email or password")
	ErrNoSession = errors.New("no valid session")
)

// nobody is the hash of a password that no one knows. Login checks it when the
// email is unknown, so that the answer takes as long as for a real account.
var nobody = HashPassword(rand.Text())

// Login checks the password, opens a session, and returns its token. The token
// itself is not stored anywhere.
func Login(ctx context.Context, pool *pgxpool.Pool, email, password string) (string, error) {
	var id int64
	hash := nobody
	err := pool.QueryRow(ctx,
		"SELECT id, password_hash FROM find_credential($1)", email).Scan(&id, &hash)
	unknown := errors.Is(err, pgx.ErrNoRows)
	if err != nil && !unknown {
		return "", fmt.Errorf("find credential: %w", err)
	}
	ok, err := VerifyPassword(ctx, password, hash)
	if err != nil {
		return "", err
	}
	if unknown || !ok {
		return "", ErrBadLogin
	}

	token := rand.Text()
	if _, err := pool.Exec(ctx, "SELECT open_session($1, $2)", id, digest(token)); err != nil {
		return "", fmt.Errorf("open session: %w", err)
	}
	return token, nil
}

// Logout ends the session of the token. An unknown token is no error.
func Logout(ctx context.Context, pool *pgxpool.Pool, token string) error {
	if _, err := pool.Exec(ctx, "SELECT close_session($1)", digest(token)); err != nil {
		return fmt.Errorf("close session: %w", err)
	}
	return nil
}

// InSession runs fn in a transaction that sees only the rows of the restaurant
// the session belongs to.
func InSession(ctx context.Context, pool *pgxpool.Pool, token string, fn func(pgx.Tx) error) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		var restaurant *int64
		row := tx.QueryRow(ctx, "SELECT use_session($1)", digest(token))
		if err := row.Scan(&restaurant); err != nil {
			return fmt.Errorf("use session: %w", err)
		}
		if restaurant == nil {
			return ErrNoSession
		}
		return fn(tx)
	})
}

func digest(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}
