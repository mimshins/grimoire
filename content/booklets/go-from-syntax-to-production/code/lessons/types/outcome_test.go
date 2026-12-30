package types

import (
	"fmt"
	"time"
)

func Example_nilDelivered() {
	defer func() { fmt.Println(recover()) }()
	var d *Delivered
	fmt.Println(Describe(d))
	// Output: runtime error: invalid memory address or nil pointer dereference
}

func ExampleDescribe() {
	at := time.Date(2027, 1, 12, 18, 52, 0, 0, time.UTC)
	fmt.Println(Describe(&Delivered{At: at}))
	fmt.Println(Describe(&Returned{Reason: "nobody home"}))
	fmt.Println(Describe(nil))
	// Output:
	// delivered at 18:52
	// returned, nobody home
	// under way
}
