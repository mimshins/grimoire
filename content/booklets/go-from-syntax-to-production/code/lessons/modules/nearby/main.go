// Command nearby prints how long a courier needs from the north to the south.
package main

import (
	"fmt"

	"example.com/eta"
	"example.com/zones"
)

func main() {
	fmt.Println(eta.Between(zones.North.Center, zones.South.Center))
}
