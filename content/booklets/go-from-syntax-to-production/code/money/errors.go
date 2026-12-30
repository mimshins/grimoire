package money

import "errors"

// Errors returned by this package. Match them with [errors.Is].
var (
	ErrCurrency         = errors.New("money: unknown currency")
	ErrCurrencyMismatch = errors.New("money: currency mismatch")
	ErrOverflow         = errors.New("money: amount out of range")
	ErrSyntax           = errors.New("money: invalid amount")
	ErrRatios           = errors.New("money: invalid allocation ratios")
	ErrRounding         = errors.New("money: invalid rounding mode")
	ErrDivisor          = errors.New("money: divisor must be positive")
)
