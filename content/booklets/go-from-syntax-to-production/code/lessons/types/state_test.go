package types

import "fmt"

func ExampleState() {
	var s State
	fmt.Println(s, Accepted, State(42))
	fmt.Printf("%v %d\n", Accepted, Accepted)
	// Output:
	// unknown accepted State(42)
	// accepted 2
}
