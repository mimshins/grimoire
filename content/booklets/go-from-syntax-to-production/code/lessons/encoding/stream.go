package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"iter"
	"time"
)

type report struct {
	Courier int64     `json:"courier_id"`
	At      time.Time `json:"at"`
	Lat     float64   `json:"lat"`
	Lng     float64   `json:"lng"`
}

// reports reads a JSON array of position reports, one at a time. It stops at
// the first error.
func reports(r io.Reader) iter.Seq2[report, error] {
	return func(yield func(report, error) bool) {
		dec := jsontext.NewDecoder(r)
		if tok, err := dec.ReadToken(); err != nil {
			yield(report{}, err)
			return
		} else if tok.Kind() != jsontext.KindBeginArray {
			yield(report{}, fmt.Errorf("want an array, got %s", tok.Kind()))
			return
		}
		for dec.PeekKind() != jsontext.KindEndArray {
			var rep report
			err := json.UnmarshalDecode(dec, &rep)
			if !yield(rep, err) || err != nil {
				return
			}
		}
		if _, err := dec.ReadToken(); err != nil { // the closing bracket
			yield(report{}, err)
		}
	}
}

// writeReports writes a JSON array without holding it in memory.
func writeReports(w io.Writer, all iter.Seq[report]) error {
	enc := jsontext.NewEncoder(w)
	if err := enc.WriteToken(jsontext.BeginArray); err != nil {
		return err
	}
	for rep := range all {
		if err := json.MarshalEncode(enc, rep); err != nil {
			return err
		}
	}
	return enc.WriteToken(jsontext.EndArray)
}

type event struct {
	Order int64 `json:"order"`
	Tip   int64 `json:"tip"`
}

// events reads one JSON object per line, until the input ends.
func events(r io.Reader) ([]event, error) {
	dec := jsontext.NewDecoder(r)
	var all []event
	for {
		var e event // a new one each time
		err := json.UnmarshalDecode(dec, &e)
		if errors.Is(err, io.EOF) {
			return all, nil
		}
		if err != nil {
			return all, err
		}
		all = append(all, e)
	}
}
