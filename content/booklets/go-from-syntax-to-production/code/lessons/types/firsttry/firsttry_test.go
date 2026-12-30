package firsttry

import (
	"encoding/json/v2"
	"fmt"
	"time"
)

func Example_nilError() {
	for _, c := range []Courier{{Name: "Wim", Hours: 31}, {Name: "Hamza", Hours: 41}} {
		if err := startShift(c); err != nil {
			fmt.Println("cannot start shift:", err)
		}
	}
	// Output:
	// cannot start shift: <nil>
	// cannot start shift: Hamza: 40 hours this week
}

func Example_nilErrorType() {
	err := startShift(Courier{Name: "Wim", Hours: 31})
	fmt.Printf("%T %v %t\n", err, err, err == nil)
	// Output: *firsttry.RuleError <nil> false
}

func Example_end() {
	s := Shift{Courier: "Joost", Started: time.Date(2026, 11, 12, 17, 0, 0, 0, time.UTC)}
	s.End(s.Started.Add(5 * time.Hour))
	fmt.Println(s.OnDuty())
	// Output: true
}

func Example_override() {
	lotte := VanCourier{Courier{Name: "Lotte"}}
	fmt.Println(lotte.Vehicle())
	fmt.Println(lotte.Notice())
	// Output:
	// van
	// Lotte is coming by bike
}

func Example_zeroState() {
	o := Offer{Order: 1021377, Courier: 212}
	fmt.Println(o.State == Accepted)
	// Output: true
}

func Example_embeddedTime() {
	type scan struct {
		time.Time
		Courier int
	}
	at := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	b, err := json.Marshal(scan{Time: at, Courier: 212})
	fmt.Println(string(b), err)
	// Output: "2027-01-12T18:40:00Z" <nil>
}
