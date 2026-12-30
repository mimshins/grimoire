package collections

import (
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"fmt"
	"maps"
	"slices"
)

func Example_missing() {
	tips := map[string]int{"Wim": 500, "Aya": 0}

	fmt.Println(tips["Aya"], tips["Joost"])

	cents, ok := tips["Joost"]
	fmt.Println(cents, ok)
	// Output:
	// 0 0
	// 0 false
}

func Example_count() {
	perZone := map[string]int{}
	for _, zone := range []string{"north", "harbor", "north", "north"} {
		perZone[zone]++
	}
	fmt.Println(perZone)
	// Output: map[harbor:1 north:3]
}

func Example_group() {
	byZone := map[string][]string{}
	add := func(zone, name string) { byZone[zone] = append(byZone[zone], name) }
	add("north", "Wim")
	add("harbor", "Aya")
	add("north", "Joost")
	fmt.Println(byZone["north"], len(byZone["south"]))
	// Output: [Wim Joost] 0
}

func Example_sortedKeys() {
	tips := map[string]int{"Wim": 500, "Joost": 350, "Aya": 0}
	for _, name := range slices.Sorted(maps.Keys(tips)) {
		fmt.Println(name, tips[name])
	}
	// Output:
	// Aya 0
	// Joost 350
	// Wim 500
}

func Example_structKey() {
	type cell struct{ X, Y int }
	seen := map[cell]int{}
	seen[cell{3, 7}]++
	seen[cell{3, 7}]++
	fmt.Println(seen[cell{3, 7}], seen[cell{7, 3}])
	// Output: 2 0
}

func Example_nilMap() {
	defer func() { fmt.Println(recover()) }()
	var late map[string]int
	fmt.Println(late["north"], len(late))
	late["north"]++
	// Output:
	// 0 0
	// assignment to entry in nil map
}

func Example_nilSliceJSON() {
	var none []string
	v1, _ := json.Marshal(none)
	v2, _ := jsonv2.Marshal(none)
	fmt.Println(string(v1), string(v2), none == nil, len(none))
	// Output: null [] true 0
}
