package drift

import "fmt"

func Example() {
	fmt.Println(invoiceFee(3850), statementFee(3850))
	fmt.Println(invoiceFee(3950), statementFee(3950))
	// Output:
	// 347 346
	// 356 356
}

func Example_refund() {
	fmt.Println(invoiceFee(-3850), statementFee(-3850))
	// Output: -346 -346
}
