package api

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"

	"github.com/jackc/pgx/v5/pgtype"
)

// A cursor is the last row of a page that is sorted by time and id, newest
// first. Clients get it as text, and send it back without reading it.
type cursor struct {
	At pgtype.Timestamptz `json:"at"`
	ID int64              `json:"id"`
}

func (c cursor) String() string {
	c.At.Time = c.At.Time.UTC()
	b, err := json.Marshal(c)
	if err != nil {
		panic(err) // a time and a number always have a JSON form
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// parseCursor reads what String wrote. No text means the start of the list.
func parseCursor(s string) (cursor, error) {
	if s == "" {
		newest := pgtype.Timestamptz{InfinityModifier: pgtype.Infinity, Valid: true}
		return cursor{newest, math.MaxInt64}, nil
	}
	var c cursor
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err == nil {
		err = json.Unmarshal(b, &c)
	}
	if err != nil || !c.At.Valid {
		return cursor{}, fmt.Errorf("%w: unknown cursor", errRequest)
	}
	return c, nil
}
