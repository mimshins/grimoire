package types

import "fmt"

func ExampleParseZone() {
	for _, name := range []string{"harbor", "harbour"} {
		zone, err := ParseZone(name)
		fmt.Printf("%q %v\n", zone, err)
	}
	// Output:
	// "harbor" <nil>
	// "" no zone is called "harbour"
}
