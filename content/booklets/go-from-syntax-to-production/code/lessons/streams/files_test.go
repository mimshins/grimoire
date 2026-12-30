package streams

import (
	"fmt"
	"io/fs"
	"testing/fstest"
)

func Example_sizes() {
	exports := fstest.MapFS{
		"2026-11/shifts.csv.gz": {Data: make([]byte, 300)},
		"2026-12/shifts.csv.gz": {Data: make([]byte, 500)},
		"2026-12/tips.csv.gz":   {Data: make([]byte, 40)},
		"2026-12/notes.txt":     {Data: []byte("ask Nadia")},
	}
	fmt.Println(Sizes(exports))
	// Output: map[2026-11:300 2026-12:540] <nil>
}

func Example_embed() {
	names, _ := fs.Glob(Zones, "zones/*")
	fmt.Println(names)
	_, err := fs.ReadFile(Zones, "zones/_defaults.csv")
	fmt.Println(err)
	// Output:
	// [zones/centre.csv zones/north.csv]
	// open zones/_defaults.csv: file does not exist
}

func Example_badName() {
	exports := fstest.MapFS{"2026-12/tips.csv.gz": {}}
	for _, name := range []string{
		"2026-12/tips.csv.gz", "/2026-12/tips.csv.gz", "./2026-12/tips.csv.gz",
	} {
		_, err := fs.Stat(exports, name)
		fmt.Println(fs.ValidPath(name), err)
	}
	// Output:
	// true <nil>
	// false open /2026-12/tips.csv.gz: file does not exist
	// false open ./2026-12/tips.csv.gz: file does not exist
}
