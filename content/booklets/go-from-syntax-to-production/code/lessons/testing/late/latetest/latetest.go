// Package latetest is the contract that every late.Log keeps.
package latetest

import (
	"errors"
	"testing"
	"time"

	"example.com/lessons/testing/late"
)

// RunLog tests the logs that newLog makes. Each call must return an empty one.
func RunLog(t *testing.T, newLog func(*testing.T) late.Log) {
	friday := time.Date(2026, 11, 27, 18, 41, 0, 0, time.UTC)

	record := func(t *testing.T, log late.Log, orderID int64, at time.Time) {
		t.Helper()
		if err := log.Record(t.Context(), orderID, at); err != nil {
			t.Fatal(err)
		}
	}
	wantLast := func(t *testing.T, log late.Log, orderID int64, want time.Time) {
		t.Helper()
		got, err := log.Last(t.Context(), orderID)
		if err != nil || !got.Equal(want) {
			t.Errorf("Last(%d) = %v, %v, want %v", orderID, got, err, want)
		}
	}

	t.Run("never paged", func(t *testing.T) {
		at, err := newLog(t).Last(t.Context(), 1)
		if !errors.Is(err, late.ErrNever) {
			t.Errorf("Last(1) = %v, %v, want ErrNever", at, err)
		}
	})
	t.Run("the last page counts", func(t *testing.T) {
		log := newLog(t)
		record(t, log, 1, friday)
		record(t, log, 1, friday.Add(15*time.Minute))
		wantLast(t, log, 1, friday.Add(15*time.Minute))
	})
	t.Run("orders are kept apart", func(t *testing.T) {
		log := newLog(t)
		record(t, log, 1, friday)
		record(t, log, 2, friday.Add(time.Minute))
		wantLast(t, log, 1, friday)
	})
}
