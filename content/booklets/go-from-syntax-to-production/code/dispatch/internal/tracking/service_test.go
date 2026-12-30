package tracking_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/tracking"
	"example.com/dispatch/internal/tracking/memory"
	"github.com/google/go-cmp/cmp"
)

// deliveries is one order whose state the test changes as time passes.
type deliveries func() tracking.Delivery

func (d deliveries) ByToken(context.Context, string) (tracking.Delivery, error) { return d(), nil }

type duty bool

func (d duty) IsOnDuty(context.Context, int64) (bool, error) { return bool(d), nil }

// log writes down what a follower hears, and when.
type log struct {
	start time.Time
	lines []string
}

func (l *log) add(what string) error {
	l.lines = append(l.lines, fmt.Sprintf("%v %s", time.Since(l.start), what))
	return nil
}
func (l *log) Position(p tracking.Position) error { return l.add(fmt.Sprint("position ", p.ID)) }
func (l *log) Delivered() error                   { return l.add("delivered") }
func (l *log) Heartbeat() error                   { return l.add("heartbeat") }

func TestFollow(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		repo := memory.New()
		service, err := tracking.New(tracking.Deps{
			Repository: repo,
			Deliveries: deliveries(func() tracking.Delivery {
				return tracking.Delivery{
					CourierID: 212, From: start, Done: time.Since(start) >= 40*time.Second,
				}
			}),
			Duty: duty(true), Now: time.Now,
			Poll: time.Second, Heartbeat: 15 * time.Second,
		})
		if err != nil {
			t.Fatal(err)
		}
		// Before the courier had the order: none of the customer's business.
		if err := repo.Add(t.Context(), 212, geo.Point{}, start.Add(-time.Minute)); err != nil {
			t.Fatal(err)
		}
		go func() {
			time.Sleep(2500 * time.Millisecond)
			if err := service.Record(t.Context(), 212, geo.Point{Lat: 1}); err != nil {
				t.Error(err)
			}
		}()

		heard := &log{start: start}
		if err := service.Follow(t.Context(), "token", 0, heard); err != nil {
			t.Fatal(err)
		}
		want := []string{"3s position 2", "18s heartbeat", "33s heartbeat", "40s delivered"}
		if diff := cmp.Diff(want, heard.lines); diff != "" {
			t.Errorf("heard (-want +got):\n%s", diff)
		}
	})
}

func TestFollowEndsWithItsContext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		service, err := tracking.New(tracking.Deps{
			Repository: memory.New(),
			Deliveries: deliveries(func() tracking.Delivery { return tracking.Delivery{} }),
			Duty:       duty(false), Now: time.Now,
			Poll: time.Second, Heartbeat: time.Hour,
		})
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
		defer cancel()
		err = service.Follow(ctx, "token", 0, &log{start: time.Now()})
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("Follow = %v", err)
		}
		if err := service.Record(ctx, 212, geo.Point{}); !errors.Is(err, tracking.ErrOffDuty) {
			t.Errorf("Record off duty = %v", err)
		}
	})
}
