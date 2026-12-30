package copies

import "fmt"

func Example_copies() {
	fmt.Println(containsString([]string{"Wim", "Aya"}, "Aya"))
	fmt.Println(containsZone([]Zone{"north", "harbor"}, "harbor"))

	fmt.Println(containsInt([]int{1, 2, 3}, 2), containsInt([]int{1, 2, 3}, 9))
	fmt.Println(containsInt([]int{305, 212}, 212))
	// Output:
	// true
	// true
	// true false
	// false
}
