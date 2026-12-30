# money

Amounts of money in Go, without floating point. An amount is a whole number of
minor units, such as cents, and a currency. Whatever could overflow, mix
currencies, or lose a cent is an error, or says how it rounds.

```sh
go get example.com/money/v2
```

```go
fee, err := money.New(3850, money.EUR).MulRate(9, 100, money.HalfUp)
```

It does not convert currencies, and it does not format for a locale. It runs on
the two Go releases that the Go team supports.
