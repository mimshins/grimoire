//go:build broken

package findings

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
)

func ExampleAdd() {
	dir, err := os.MkdirTemp("", "roster")
	if err != nil {
		log.Fatal(err)
	}
	defer func() { _ = os.RemoveAll(dir) }()
	path := filepath.Join(dir, "tuesday.txt")

	fmt.Println(Save(path, []string{"Aya;201", "Joost;207", "Wim;212"}))
	fmt.Println(Add(path, "Lotte;305"))
	fmt.Println(Add(path, "Hamza;311"))
	text, err := os.ReadFile(path)
	fmt.Printf("%q %v\n", text, err)
	// Output:
	// <nil>
	// <nil>
	// <nil>
	// "Hamza;311\n" <nil>
}
