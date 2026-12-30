package types

// Courier is somebody who delivers.
type Courier struct {
	ID    int
	Name  string
	Hours int // worked this week
}

// RuleError says which rule keeps a courier off a shift.
type RuleError struct{ Courier, Rule string }

func (e *RuleError) Error() string { return e.Courier + ": " + e.Rule }

// check returns a *RuleError if a rule keeps c off a shift.
func check(c Courier) error {
	if c.Hours >= 40 {
		return &RuleError{Courier: c.Name, Rule: "40 hours this week"}
	}
	return nil
}
