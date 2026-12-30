package payouts

import (
	"cmp"
	"errors"
	"fmt"
	"iter"
	"slices"

	"example.com/money/v2"
)

// A courier earns a base fee for each delivery and a rate for each kilometer.
const (
	baseFeeMinor  = 350
	perKmFeeMinor = 60
)

// Leg is the part of a delivered order that one courier carried.
type Leg struct {
	OrderID   int64
	CourierID int64
	Meters    int
	Tip       money.Amount // the tip of the whole order
}

// Line is what one leg pays.
type Line struct {
	OrderID  int64
	Fee, Tip money.Amount
}

// Payout is what one courier earns in one week. Lines is empty on payouts read
// back from a [Repository].
type Payout struct {
	CourierID  int64
	Deliveries int
	Fees       money.Amount
	Tips       money.Amount
	Total      money.Amount
	Lines      []Line
}

// Compute turns the legs of a week into one payout per courier, by courier.
// Couriers who shared an order share its tip by the distance each covered.
func Compute(legs []Leg) ([]Payout, error) {
	legs = slices.Clone(legs)
	slices.SortFunc(legs, func(a, b Leg) int {
		return cmp.Or(cmp.Compare(a.OrderID, b.OrderID), cmp.Compare(a.CourierID, b.CourierID))
	})
	byCourier := map[int64]*Payout{}
	for order := range byOrder(legs) {
		tips, err := shareTip(order)
		if err != nil {
			return nil, fmt.Errorf("tip of order %d: %w", order[0].OrderID, err)
		}
		for i, leg := range order {
			p := byCourier[leg.CourierID]
			if p == nil {
				p = &Payout{CourierID: leg.CourierID}
				byCourier[leg.CourierID] = p
			}
			if err := p.add(leg, tips[i]); err != nil {
				return nil, fmt.Errorf("payout of courier %d: %w", leg.CourierID, err)
			}
		}
	}
	payouts := make([]Payout, 0, len(byCourier))
	for _, p := range byCourier {
		payouts = append(payouts, *p)
	}
	slices.SortFunc(payouts, func(a, b Payout) int { return cmp.Compare(a.CourierID, b.CourierID) })
	return payouts, nil
}

// byOrder yields the runs of legs, sorted by order, that share an order.
func byOrder(legs []Leg) iter.Seq[[]Leg] {
	return func(yield func([]Leg) bool) {
		for start := 0; start < len(legs); {
			end := start + 1
			for end < len(legs) && legs[end].OrderID == legs[start].OrderID {
				end++
			}
			if !yield(legs[start:end]) {
				return
			}
			start = end
		}
	}
}

func shareTip(order []Leg) ([]money.Amount, error) {
	ratios := make([]int64, len(order))
	for i, leg := range order {
		ratios[i] = int64(max(leg.Meters, 1))
	}
	return order[0].Tip.Allocate(ratios...)
}

func legFee(meters int, currency money.Currency) (money.Amount, error) {
	ride, err := money.New(perKmFeeMinor, currency).MulRate(int64(meters), 1000, money.HalfEven)
	if err != nil {
		return money.Amount{}, err
	}
	return money.New(baseFeeMinor, currency).Add(ride)
}

func (p *Payout) add(leg Leg, tip money.Amount) error {
	fee, err := legFee(leg.Meters, leg.Tip.Currency())
	if err != nil {
		return err
	}
	var errFees, errTips, errTotal error
	p.Fees, errFees = p.Fees.Add(fee)
	p.Tips, errTips = p.Tips.Add(tip)
	p.Total, errTotal = p.Fees.Add(p.Tips)
	p.Deliveries++
	p.Lines = append(p.Lines, Line{OrderID: leg.OrderID, Fee: fee, Tip: tip})
	return errors.Join(errFees, errTips, errTotal)
}
