package firsttry

// Courier is somebody who delivers.
type Courier struct {
	Name  string
	Hours int // worked this week
}

// RuleError says which rule keeps a courier off a shift.
type RuleError struct{ Courier, Rule string }

func (e *RuleError) Error() string { return e.Courier + ": " + e.Rule }

func check(c Courier) *RuleError {
	if c.Hours >= 40 {
		return &RuleError{Courier: c.Name, Rule: "40 hours this week"}
	}
	return nil
}

func startShift(c Courier) error {
	return check(c)
}

// Vehicle says what the courier rides.
func (c Courier) Vehicle() string { return "bike" }

// Notice is what the customer reads.
func (c Courier) Notice() string {
	return c.Name + " is coming by " + c.Vehicle()
}

// VanCourier is a courier with a van.
type VanCourier struct{ Courier }

// Vehicle says what the courier drives.
func (VanCourier) Vehicle() string { return "van" }
