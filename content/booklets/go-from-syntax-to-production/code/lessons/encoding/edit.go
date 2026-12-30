package encoding

import (
	"encoding/json/v2"
	"errors"
)

type order struct {
	ID      int64
	Courier int64
	Cents   int64 // the tip
	Note    string
}

// edit changes what a customer may change, and leaves the rest of o alone.
func (o *order) edit(body []byte) error {
	fields := &struct {
		Cents int64  `json:"tip"`
		Note  string `json:"note"`
	}{o.Cents, o.Note}

	err := json.Unmarshal(body, &fields, json.RejectUnknownMembers(true))
	if err != nil {
		return err
	}
	if fields == nil {
		return errors.New("edit must be a JSON object")
	}
	if fields.Cents < 0 {
		return errors.New("tip cannot be negative")
	}
	o.Cents, o.Note = fields.Cents, fields.Note
	return nil
}
