//go:build go1.21

package values

import "fmt"

// This file is compiled as Go 1.21, whatever go.mod says.
func Example_loopVariableBefore() {
	var reminders []func()
	for _, name := range []string{"Aya", "Joost", "Wim"} {
		reminders = append(reminders, func() { fmt.Println("text", name) })
	}
	for _, send := range reminders {
		send()
	}
	// Output:
	// text Wim
	// text Wim
	// text Wim
}
