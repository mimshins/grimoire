package money

import "fmt"

// Currency is an ISO 4217 currency that this package supports. The only values
// are the variables below, what [ParseCurrency] returns, and the zero
// Currency, which means none.
//
// In version 1, Currency was a string, so New(500, "eur") compiled and failed
// much later, if at all.
type Currency struct {
	code     string
	decimals int
}

// Supported currencies. They are variables because Go has no struct constants.
// Do not assign to them.
var (
	BHD = Currency{"BHD", 3}
	CHF = Currency{"CHF", 2}
	DKK = Currency{"DKK", 2}
	EUR = Currency{"EUR", 2}
	GBP = Currency{"GBP", 2}
	ISK = Currency{"ISK", 0}
	JPY = Currency{"JPY", 0}
	KRW = Currency{"KRW", 0}
	KWD = Currency{"KWD", 3}
	NOK = Currency{"NOK", 2}
	PLN = Currency{"PLN", 2}
	SEK = Currency{"SEK", 2}
	TND = Currency{"TND", 3}
	USD = Currency{"USD", 2}
)

// ParseCurrency returns the supported currency with the given code.
func ParseCurrency(code string) (Currency, error) {
	for _, c := range [...]Currency{
		BHD, CHF, DKK, EUR, GBP, ISK, JPY, KRW, KWD, NOK, PLN, SEK, TND, USD,
	} {
		if c.code == code {
			return c, nil
		}
	}
	return Currency{}, fmt.Errorf("%w: %q", ErrCurrency, code)
}

// Code returns the ISO 4217 code, or "" for no currency.
func (c Currency) Code() string { return c.code }

// String returns the code.
func (c Currency) String() string { return c.code }

// Decimals returns how many digits follow the decimal point.
func (c Currency) Decimals() int { return c.decimals }

// MarshalText writes the code.
func (c Currency) MarshalText() ([]byte, error) { return []byte(c.code), nil }

// UnmarshalText reads a supported code, or "" for no currency.
func (c *Currency) UnmarshalText(text []byte) error {
	if len(text) == 0 {
		*c = Currency{}
		return nil
	}
	parsed, err := ParseCurrency(string(text))
	if err != nil {
		return err
	}
	*c = parsed
	return nil
}
