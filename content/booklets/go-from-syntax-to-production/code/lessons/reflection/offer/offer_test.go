package offer

import "fmt"

func Example() {
	state, err := Parse("withdrawn", StateValues())
	fmt.Println(state, int(state), err)

	_, err = Parse("harbour", ZoneValues())
	fmt.Println(err)

	fmt.Println(State(42))
	// Output:
	// withdrawn 2 <nil>
	// "harbour" is none of [north harbor old town]
	// State(42)
}
