package tenancy_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"delivery/pg"
	"delivery/tenancy"

	"github.com/jackc/pgx/v5"
)

const password = "extra syrup on the kunefe"

func TestVerifyPassword(t *testing.T) {
	// Made with other settings than today's: 12 MiB and three passes.
	const old = "$argon2id$v=19$m=12288,t=3,p=1$c2l4dGVlbiBieXRlIHNsdA$ojP8J8F7k2Vn6mgwwLSkKk55gKpT/C/Leaua1qsvAzc"

	for name, stored := range map[string]string{"new": tenancy.HashPassword(password), "old": old} {
		if ok, err := tenancy.VerifyPassword(t.Context(), password, stored); !ok || err != nil {
			t.Errorf("%s hash, right password: got %v, %v", name, ok, err)
		}
		if ok, err := tenancy.VerifyPassword(t.Context(), password+" ", stored); ok || err != nil {
			t.Errorf("%s hash, wrong password: got %v, %v", name, ok, err)
		}
	}
	if _, err := tenancy.VerifyPassword(t.Context(), password, "$2a$10$notargon"); err == nil {
		t.Error("a bcrypt hash was accepted")
	}
}

func TestVerifyPasswordCanceled(t *testing.T) {
	stored := tenancy.HashPassword(password)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	// With every slot taken, a canceled attempt must leave and not queue up.
	errs := make(chan error, 200)
	start := time.Now()
	for range cap(errs) {
		go func() {
			_, err := tenancy.VerifyPassword(ctx, password, stored)
			errs <- err
		}()
	}
	canceled := 0
	for range cap(errs) {
		if errors.Is(<-errs, context.Canceled) {
			canceled++
		}
	}
	t.Logf("%d of %d left the queue, %v", canceled, cap(errs), time.Since(start))
	if canceled == 0 {
		t.Error("canceled attempts were all computed")
	}
}

func TestSession(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)

	const email = "session-test@example.com"
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, email); err != nil {
			t.Fatal(err)
		}
	}
	const remove = "DELETE FROM credentials WHERE email = $1"
	if _, err := pool.Exec(ctx, remove, email); err != nil {
		t.Skip(err)
	}
	t.Cleanup(func() { pool.Exec(ctx, remove, email) })
	if _, err := pool.Exec(ctx, `INSERT INTO credentials (restaurant_id, email, password_hash)
		VALUES (1644, $1, $2)`, email, tenancy.HashPassword(password)); err != nil {
		t.Fatal(err)
	}

	login := func() string {
		t.Helper()
		token, err := tenancy.Login(ctx, pool, email, password)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	// The pool of the test may belong to a superuser, so the query becomes app.
	use := func(token string) (first, last int64, err error) {
		err = tenancy.InSession(ctx, pool, token, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, "SET LOCAL ROLE app"); err != nil {
				return err
			}
			return tx.QueryRow(ctx,
				"SELECT min(restaurant_id), max(restaurant_id) FROM delivery.orders").Scan(&first, &last)
		})
		return first, last, err
	}

	if _, err := tenancy.Login(ctx, pool, email, "wrong"); !errors.Is(err, tenancy.ErrBadLogin) {
		t.Errorf("wrong password: got %v", err)
	}
	if _, err := tenancy.Login(ctx, pool, "nobody@example.com", password); !errors.Is(err, tenancy.ErrBadLogin) {
		t.Errorf("unknown email: got %v", err)
	}

	token := login()
	if first, last, err := use(token); first != 1644 || last != 1644 || err != nil {
		t.Errorf("live session: saw restaurants %d to %d, %v", first, last, err)
	}
	if err := tenancy.Logout(ctx, pool, token); err != nil {
		t.Fatal(err)
	}
	if _, _, err := use(token); !errors.Is(err, tenancy.ErrNoSession) {
		t.Errorf("after logout: got %v", err)
	}

	const mine = " WHERE credential_id = (SELECT id FROM credentials WHERE email = $1)"
	token = login()
	exec("UPDATE sessions SET last_used_at = now() - interval '31 minutes'" + mine)
	if _, _, err := use(token); !errors.Is(err, tenancy.ErrNoSession) {
		t.Errorf("idle session: got %v", err)
	}
	token = login()
	exec("UPDATE sessions SET expires_at = now()" + mine)
	if _, _, err := use(token); !errors.Is(err, tenancy.ErrNoSession) {
		t.Errorf("expired session: got %v", err)
	}
}
