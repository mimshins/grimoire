package ids

import (
	"fmt"
	"uuid"
)

func Example() {
	token := uuid.New()   // random, for most purposes
	event := uuid.NewV7() // starts with the time, for things you sort
	later := uuid.NewV7()
	fmt.Println(token != event, event.Compare(later))

	id, err := uuid.Parse("F81D4FAE-7DEC-11D0-A765-00A0C91E6BF6")
	fmt.Println(id, err)
	// Output:
	// true -1
	// f81d4fae-7dec-11d0-a765-00a0c91e6bf6 <nil>
}
