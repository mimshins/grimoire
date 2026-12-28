package flow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// ErrKeyReused means that a key came back with a different request.
var ErrKeyReused = errors.New("flow: idempotency key used for another request")

// Once answers a request that a client may send again. The first time it runs do
// and saves the response with what do wrote. After that it returns the response.
// Put the client's identity in the key, or one client can read another's answer.
func Once[T any](ctx context.Context, tx pgx.Tx, key string, request any, do func() (T, error)) (T, error) {
	var out T
	body, err := json.Marshal(request)
	if err != nil {
		return out, fmt.Errorf("encode request: %w", err)
	}
	// A second request with this key waits here until the first one has ended.
	tag, err := tx.Exec(ctx, `
		INSERT INTO idempotency_keys (key, request) VALUES ($1, $2)
		ON CONFLICT (key) DO NOTHING`, key, json.RawMessage(body))
	if err != nil {
		return out, fmt.Errorf("claim key: %w", err)
	}
	if tag.RowsAffected() == 0 {
		var same bool
		var saved json.RawMessage
		err := tx.QueryRow(ctx, `
			SELECT request = $2, response FROM idempotency_keys
			WHERE key = $1`, key, json.RawMessage(body)).Scan(&same, &saved)
		if err != nil {
			return out, fmt.Errorf("read saved response: %w", err)
		}
		if !same {
			return out, ErrKeyReused
		}
		return out, json.Unmarshal(saved, &out)
	}

	if out, err = do(); err != nil {
		return out, err
	}
	response, err := json.Marshal(out)
	if err != nil {
		return out, fmt.Errorf("encode response: %w", err)
	}
	_, err = tx.Exec(ctx, `
		UPDATE idempotency_keys SET response = $2 WHERE key = $1`, key, json.RawMessage(response))
	return out, err
}
