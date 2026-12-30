// Package drift holds the commission as two services computed it before they
// shared a library.
package drift

// invoiceFee is from the order service. It adds half before it cuts, which
// rounds half a cent up.
func invoiceFee(cents int64) int64 {
	return (cents*9 + 50) / 100
}

// statementFee is from Dispatch. It rounds half a cent to the even neighbor.
func statementFee(cents int64) int64 {
	fee, rest := cents*9/100, cents*9%100
	if rest > 50 || rest == 50 && fee%2 == 1 {
		fee++
	}
	return fee
}
