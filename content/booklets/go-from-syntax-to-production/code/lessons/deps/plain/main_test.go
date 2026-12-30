package main

import (
	"fmt"
	"os"
)

func ExampleClean() {
	fmt.Println(Clean(" Don't ring, the baby's asleep "))
	// Output: Don't ring, the baby's asleep
}

func Example_writePage() {
	if err := writePage(os.Stdout, "<b>Don't</b> ring"); err != nil {
		fmt.Println(err)
	}
	// Output: <p>&lt;b&gt;Don&#39;t&lt;/b&gt; ring</p>
}
