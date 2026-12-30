package money

import (
	"fmt"
	"math"
)

// Allocate splits a into one part for each ratio, in proportion, and the parts
// always add up to a. Units that do not divide are handed out one at a time to
// the first parts with a ratio above zero.
func (a Amount) Allocate(ratios ...int64) ([]Amount, error) {
	total, err := sumRatios(ratios)
	if err != nil {
		return nil, err
	}
	parts := make([]Amount, len(ratios))
	left := a.minor
	for i, r := range ratios {
		// r <= total, so the share is never larger than a and always fits.
		q, _, _ := mulDiv(magnitude(a.minor), uint64(r), total)
		share, _ := signed(q, a.minor < 0)
		parts[i] = New(share, a.currency)
		left -= share
	}
	step := int64(a.Sign())
	for i := 0; left != 0; i++ {
		if ratios[i] > 0 {
			parts[i].minor += step
			left -= step
		}
	}
	return parts, nil
}

func sumRatios(ratios []int64) (uint64, error) {
	var total int64
	for _, r := range ratios {
		if r < 0 || r > math.MaxInt64-total {
			return 0, fmt.Errorf("%w: %v", ErrRatios, ratios)
		}
		total += r
	}
	if total == 0 {
		return 0, fmt.Errorf("%w: %v", ErrRatios, ratios)
	}
	return uint64(total), nil
}
