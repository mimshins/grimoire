//go:build broken

package late_test

import (
	"context"
	"testing"
	"time"

	"example.com/lessons/testing/late"
	"example.com/lessons/testing/late/latetest"
)

// oldLog is the log as it was before the database.
type oldLog map[int64]time.Time

func (o oldLog) Last(_ context.Context, orderID int64) (time.Time, error) {
	return o[orderID], nil
}

func (o oldLog) Record(_ context.Context, orderID int64, at time.Time) error {
	o[orderID] = at
	return nil
}

func TestOldLog(t *testing.T) {
	latetest.RunLog(t, func(*testing.T) late.Log { return oldLog{} })
}
