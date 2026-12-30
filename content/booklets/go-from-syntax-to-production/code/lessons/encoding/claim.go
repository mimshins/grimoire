package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"strings"
)

// claim is what a courier wants back for something bought on the job.
type claim struct {
	Courier int64  `json:"courier_id"`
	Cents   int64  `json:"amount"`
	Reason  string `json:"reason"`
}

// readClaim is the first version. It believes everything.
func readClaim(r io.Reader) (claim, error) {
	var c claim
	err := json.UnmarshalRead(r, &c)
	return c, err
}

const maxClaim = 100_00 // cents, more needs a phone call

// parseClaim accepts a claim that it understands completely, and that makes
// sense.
func parseClaim(r io.Reader) (claim, error) {
	var c claim
	if err := json.UnmarshalRead(r, &c, json.RejectUnknownMembers(true)); err != nil {
		return claim{}, fmt.Errorf("read claim: %w", err)
	}
	if err := c.validate(); err != nil {
		return claim{}, fmt.Errorf("claim: %w", err)
	}
	return c, nil
}

func (c claim) validate() error {
	var errs []error
	if c.Courier <= 0 {
		errs = append(errs, errors.New("courier_id is missing"))
	}
	if c.Cents <= 0 || c.Cents > maxClaim {
		errs = append(errs,
			fmt.Errorf("amount is %d, want 1 to %d", c.Cents, maxClaim))
	}
	if strings.TrimSpace(c.Reason) == "" {
		errs = append(errs, errors.New("reason is empty"))
	}
	return errors.Join(errs...)
}

// explain says what is wrong with a body, in words for the person who sent it.
func explain(err error) string {
	if e, ok := errors.AsType[*json.SemanticError](err); ok {
		if e.Err == json.ErrUnknownName {
			return fmt.Sprintf("%s is not a field we know", e.JSONPointer)
		}
		return fmt.Sprintf("%s has the wrong type or value", e.JSONPointer)
	}
	if e, ok := errors.AsType[*jsontext.SyntacticError](err); ok {
		if e.Err == jsontext.ErrDuplicateName {
			return fmt.Sprintf("%s appears twice", e.JSONPointer)
		}
		return fmt.Sprintf("not valid JSON near byte %d", e.ByteOffset)
	}
	return "cannot read the body"
}
