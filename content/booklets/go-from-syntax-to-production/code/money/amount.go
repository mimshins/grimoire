package money

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Amount is a sum of money. It is comparable: two amounts are == when they have
// the same number of minor units and the same currency.
type Amount struct {
	minor    int64
	currency Currency
}

// New returns minor units of c: New(3850, EUR) is 38.50 EUR.
//
// New does not check c. Use [ParseCurrency] for a code from outside the program.
func New(minor int64, c Currency) Amount {
	return Amount{minor: minor, currency: c}
}

// Parse reads a decimal number such as "38.50" or "-5" as an amount of c.
// It accepts at most as many decimals as c has.
func Parse(s string, c Currency) (Amount, error) {
	places, ok := decimals(string(c))
	if !ok {
		return Amount{}, fmt.Errorf("%w: %q", ErrCurrency, c)
	}
	digits, negative := strings.CutPrefix(s, "-")
	whole, frac, hasPoint := strings.Cut(digits, ".")
	if whole == "" || hasPoint && frac == "" || len(frac) > places {
		return Amount{}, fmt.Errorf("%w: %q as %s", ErrSyntax, s, c)
	}
	// ParseUint rejects signs, spaces and everything else that is not a digit.
	units, err := strconv.ParseUint(whole+frac+strings.Repeat("0", places-len(frac)), 10, 64)
	if err != nil {
		if errors.Is(err, strconv.ErrRange) {
			return Amount{}, fmt.Errorf("%w: %q", ErrOverflow, s)
		}
		return Amount{}, fmt.Errorf("%w: %q as %s", ErrSyntax, s, c)
	}
	minor, ok := signed(units, negative)
	if !ok {
		return Amount{}, fmt.Errorf("%w: %q", ErrOverflow, s)
	}
	return New(minor, c), nil
}

// Minor returns the amount in minor units.
func (a Amount) Minor() int64 { return a.minor }

// Currency returns the currency of the amount.
func (a Amount) Currency() Currency { return a.currency }

// CurrencyCode returns the ISO 4217 code of the amount.
//
// Deprecated: use a.Currency().Code(). Version 2 has no CurrencyCode.
//
//go:fix inline
func (a Amount) CurrencyCode() string { return a.Currency().Code() }

// Sign returns -1, 0 or +1 for a negative, zero or positive amount.
func (a Amount) Sign() int {
	switch {
	case a.minor < 0:
		return -1
	case a.minor > 0:
		return 1
	}
	return 0
}

// Decimal returns the number alone, with all decimals of the currency: "38.50".
func (a Amount) Decimal() string {
	places := a.currency.Decimals()
	digits := strconv.FormatUint(magnitude(a.minor), 10)
	if pad := places + 1 - len(digits); pad > 0 {
		digits = strings.Repeat("0", pad) + digits
	}
	if places > 0 {
		point := len(digits) - places
		digits = digits[:point] + "." + digits[point:]
	}
	if a.minor < 0 {
		return "-" + digits
	}
	return digits
}

// String returns the number and the code, "38.50 EUR". The zero Amount is "0".
func (a Amount) String() string {
	if a == (Amount{}) {
		return "0"
	}
	return a.Decimal() + " " + string(a.currency)
}

// magnitude returns |v|, which for math.MinInt64 does not fit an int64.
func magnitude(v int64) uint64 {
	if v < 0 {
		return -uint64(v)
	}
	return uint64(v)
}

// signed puts the sign back on a magnitude, if the result fits an int64.
func signed(u uint64, negative bool) (int64, bool) {
	if negative {
		return int64(-u), u <= 1<<63
	}
	return int64(u), u <= math.MaxInt64
}
