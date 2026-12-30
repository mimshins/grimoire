package money_test

import (
	"encoding/json/v2"
	"errors"
	"fmt"

	"example.com/money/v2"
)

func ExampleParse() {
	food, err := money.Parse("38.50", money.EUR)
	if err != nil {
		fmt.Println(err)
		return
	}
	total, err := food.Add(money.New(500, money.EUR))
	fmt.Println(total, err)
	// Output: 43.50 EUR <nil>
}

func ExampleAmount_Add() {
	_, err := money.New(100, money.EUR).Add(money.New(100, money.USD))
	fmt.Println(errors.Is(err, money.ErrCurrencyMismatch))
	// Output: true
}

func ExampleAmount_MulRate() {
	fee, err := money.New(3850, money.EUR).MulRate(9, 100, money.HalfEven)
	fmt.Println(fee, err)
	// Output: 3.46 EUR <nil>
}

func ExampleAmount_Allocate() {
	parts, err := money.New(500, money.EUR).Allocate(1, 1, 1)
	fmt.Println(parts, err)
	// Output: [1.67 EUR 1.67 EUR 1.66 EUR] <nil>
}

func ExampleAmount_MarshalText() {
	out, err := json.Marshal(struct {
		Tip money.Amount `json:"tip"`
	}{money.New(500, money.EUR)})
	fmt.Println(string(out), err)
	// Output: {"tip":"5.00 EUR"} <nil>
}
