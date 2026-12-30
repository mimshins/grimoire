package types

import (
	"fmt"
	"time"
)

func Example_end() {
	s := Shift{Courier: "Joost", Started: time.Date(2026, 11, 12, 17, 0, 0, 0, time.UTC)}
	s.End(s.Started.Add(5 * time.Hour))
	fmt.Println(s.OnDuty())
	// Output: false
}

func Example_nilInterfaces() {
	var missing *RuleError
	hamza := &RuleError{Courier: "Hamza", Rule: "40 hours this week"}
	for _, err := range []error{nil, missing, hamza} {
		fmt.Printf("%T %t\n", err, err == nil)
	}
	// Output:
	// <nil> true
	// *types.RuleError false
	// *types.RuleError false
}

func Example_nilReceiver() {
	defer func() { fmt.Println(recover()) }()
	var missing *RuleError
	fmt.Println(missing)
	fmt.Println(missing.Error())
	// Output:
	// <nil>
	// runtime error: invalid memory address or nil pointer dereference
}

func Example_check() {
	err := check(Courier{Name: "Wim", Hours: 31})
	fmt.Println(err == nil)
	// Output: true
}
