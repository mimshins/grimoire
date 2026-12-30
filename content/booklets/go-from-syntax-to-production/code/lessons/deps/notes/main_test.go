package main

import "fmt"

func ExampleClean() {
	fmt.Println(Clean(`<b>Don't</b> ring, the baby's asleep`))
	// Output: Don&#39;t ring, the baby&#39;s asleep
}
