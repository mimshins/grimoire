// Package service is two parts of Dispatch in miniature, small enough to wire in
// three ways: by hand, with Wire, and with Fx.
package service

import (
	"errors"
	"time"
)

// Clock tells the time.
type Clock func() time.Time

// NewClock returns the real clock.
func NewClock() Clock { return time.Now }

// Limits are settings, read by main.
type Limits struct{ Couriers int }

// Shifts knows who is on duty.
type Shifts struct{ now Clock }

// NewShifts returns an evening with three couriers.
func NewShifts(now Clock) *Shifts { return &Shifts{now: now} }

// Near lists the couriers on duty, nearest first.
func (s *Shifts) Near() []string { return []string{"Wim", "Aya", "Joost"} }

// Fleet is what offers needs to know about couriers.
type Fleet interface{ Near() []string }

// Offers decides who is asked first.
type Offers struct {
	fleet  Fleet
	now    Clock
	limits Limits
}

// NewOffers returns Offers, or says what is missing.
func NewOffers(fleet Fleet, now Clock, limits Limits) (*Offers, error) {
	if fleet == nil || now == nil || limits.Couriers <= 0 {
		return nil, errors.New("offers: fleet, clock and a positive limit are required")
	}
	return &Offers{fleet: fleet, now: now, limits: limits}, nil
}

// Next returns the couriers who get the next order.
func (o *Offers) Next() []string {
	near := o.fleet.Near()
	return near[:min(o.limits.Couriers, len(near))]
}
