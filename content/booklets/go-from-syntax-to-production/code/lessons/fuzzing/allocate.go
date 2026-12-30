package fuzzing

import (
	"cmp"
	"errors"
	"math/bits"
	"slices"
)

// Allocate splits cents by the ratios, and the parts add up to cents. The cents
// that don't divide go to the largest remainders, so nobody with a higher ratio
// gets less than somebody with a lower one.
func Allocate(cents uint32, ratios ...uint32) ([]uint32, error) {
	var total uint64
	for _, r := range ratios {
		total += uint64(r)
	}
	if total == 0 {
		return nil, errors.New("nothing to divide by")
	}
	parts := make([]uint32, len(ratios))
	rests := make([]uint64, len(ratios))
	order := make([]int, len(ratios))
	left := cents
	for i, r := range ratios {
		hi, lo := bits.Mul64(uint64(cents), uint64(r))
		share, rest := bits.Div64(hi, lo, total)
		parts[i], rests[i], order[i] = uint32(share), rest, i
		left -= parts[i]
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(rests[b], rests[a]) })
	for _, i := range order[:left] {
		parts[i]++
	}
	return parts, nil
}
