package money

import "fmt"

// Currency is an ISO 4217 alphabetic code.
type Currency string

// Supported currencies.
const (
	BHD Currency = "BHD"
	CHF Currency = "CHF"
	DKK Currency = "DKK"
	EUR Currency = "EUR"
	GBP Currency = "GBP"
	ISK Currency = "ISK"
	JPY Currency = "JPY"
	KRW Currency = "KRW"
	KWD Currency = "KWD"
	NOK Currency = "NOK"
	PLN Currency = "PLN"
	SEK Currency = "SEK"
	TND Currency = "TND"
	USD Currency = "USD"
)

// decimals returns the number of minor unit digits ISO 4217 gives the code.
func decimals(code string) (int, bool) {
	switch Currency(code) {
	case ISK, JPY, KRW:
		return 0, true
	case CHF, DKK, EUR, GBP, NOK, PLN, SEK, USD:
		return 2, true
	case BHD, KWD, TND:
		return 3, true
	}
	return 0, false
}

// ParseCurrency returns the supported currency with the given code.
func ParseCurrency(code string) (Currency, error) {
	if _, ok := decimals(code); !ok {
		return "", fmt.Errorf("%w: %q", ErrCurrency, code)
	}
	return Currency(code), nil
}

// Code returns the ISO 4217 code, or "" for no currency.
func (c Currency) Code() string { return string(c) }

// Decimals returns how many digits follow the decimal point. A currency that
// is not supported is treated as having two.
func (c Currency) Decimals() int {
	if d, ok := decimals(string(c)); ok {
		return d
	}
	return 2
}
