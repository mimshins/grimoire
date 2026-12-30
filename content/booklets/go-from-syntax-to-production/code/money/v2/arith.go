package money

import (
	"cmp"
	"fmt"
	"math"
	"math/bits"
)

// commonCurrency returns the currency an operation on a and b happens in. The
// zero Amount adopts the currency of the other side.
func commonCurrency(a, b Amount) (Currency, error) {
	switch {
	case a.currency == b.currency, b == (Amount{}):
		return a.currency, nil
	case a == (Amount{}):
		return b.currency, nil
	}
	return Currency{}, fmt.Errorf("%w: %q and %q", ErrCurrencyMismatch, a.currency, b.currency)
}

// Add returns a+b.
func (a Amount) Add(b Amount) (Amount, error) {
	c, err := commonCurrency(a, b)
	if err != nil {
		return Amount{}, err
	}
	sum := a.minor + b.minor
	// Overflow happened if both operands disagree in sign with the result.
	if (a.minor^sum)&(b.minor^sum) < 0 {
		return Amount{}, fmt.Errorf("%w: %v + %v", ErrOverflow, a, b)
	}
	return New(sum, c), nil
}

// Sub returns a-b.
func (a Amount) Sub(b Amount) (Amount, error) {
	c, err := commonCurrency(a, b)
	if err != nil {
		return Amount{}, err
	}
	diff := a.minor - b.minor
	if (a.minor^b.minor)&(a.minor^diff) < 0 {
		return Amount{}, fmt.Errorf("%w: %v - %v", ErrOverflow, a, b)
	}
	return New(diff, c), nil
}

// Neg returns -a. The most negative amount has no negation.
func (a Amount) Neg() (Amount, error) {
	if a.minor == math.MinInt64 {
		return Amount{}, fmt.Errorf("%w: -(%v)", ErrOverflow, a)
	}
	return New(-a.minor, a.currency), nil
}

// Cmp returns -1, 0 or +1 as a is less than, equal to, or greater than b.
func (a Amount) Cmp(b Amount) (int, error) {
	if _, err := commonCurrency(a, b); err != nil {
		return 0, err
	}
	return cmp.Compare(a.minor, b.minor), nil
}

// Mul returns a*n.
func (a Amount) Mul(n int64) (Amount, error) {
	hi, lo := bits.Mul64(magnitude(a.minor), magnitude(n))
	minor, ok := signed(lo, (a.minor < 0) != (n < 0))
	if hi != 0 || !ok {
		return Amount{}, fmt.Errorf("%w: %v * %d", ErrOverflow, a, n)
	}
	return New(minor, a.currency), nil
}

// RoundingMode says what to do with a fraction of a minor unit.
type RoundingMode int

// Rounding modes. The zero RoundingMode is invalid, so that a forgotten mode is
// an error and not a silent choice.
const (
	HalfEven RoundingMode = iota + 1 // nearest, ties to the even unit
	HalfUp                           // nearest, ties away from zero
	Down                             // toward zero
)

// MulRate returns a*num/den, rounded to a whole minor unit by mode. A 9% fee is
// MulRate(9, 100, HalfEven). The product may exceed int64; only the result has
// to fit.
func (a Amount) MulRate(num, den int64, mode RoundingMode) (Amount, error) {
	if den <= 0 {
		return Amount{}, fmt.Errorf("%w: %d", ErrDivisor, den)
	}
	if mode < HalfEven || mode > Down {
		return Amount{}, fmt.Errorf("%w: %d", ErrRounding, mode)
	}
	overflow := func() error {
		return fmt.Errorf("%w: %v * %d/%d", ErrOverflow, a, num, den)
	}
	q, rem, ok := mulDiv(magnitude(a.minor), magnitude(num), uint64(den))
	if !ok {
		return Amount{}, overflow()
	}
	if roundsAway(q, rem, uint64(den), mode) {
		q++
	}
	minor, ok := signed(q, (a.minor < 0) != (num < 0))
	if !ok {
		return Amount{}, overflow()
	}
	return New(minor, a.currency), nil
}

// mulDiv computes x*y/den with a 128-bit product. It reports false when the
// quotient does not fit 64 bits.
func mulDiv(x, y, den uint64) (quo, rem uint64, ok bool) {
	hi, lo := bits.Mul64(x, y)
	if hi >= den {
		return 0, 0, false
	}
	quo, rem = bits.Div64(hi, lo, den)
	return quo, rem, true
}

// roundsAway reports whether the quotient q with remainder rem goes up by one.
func roundsAway(q, rem, den uint64, mode RoundingMode) bool {
	// rem < den <= MaxInt64, so doubling cannot overflow.
	switch mode {
	case HalfUp:
		return 2*rem >= den
	case HalfEven:
		return 2*rem > den || 2*rem == den && q%2 == 1
	}
	return false
}
