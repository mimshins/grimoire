package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
)

// position is written as GeoJSON does it: longitude first.
type position struct{ Lat, Lng float64 }

var (
	_ json.MarshalerTo     = position{}
	_ json.UnmarshalerFrom = (*position)(nil)
)

// MarshalJSONTo implements [json.MarshalerTo].
func (p position) MarshalJSONTo(enc *jsontext.Encoder) error {
	return json.MarshalEncode(enc, [2]float64{p.Lng, p.Lat})
}

// UnmarshalJSONFrom implements [json.UnmarshalerFrom].
func (p *position) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	var pair [2]float64
	if err := json.UnmarshalDecode(dec, &pair); err != nil {
		return err
	}
	if pair[1] < -90 || pair[1] > 90 {
		return errors.New("latitude is not on this planet")
	}
	*p = position{Lat: pair[1], Lng: pair[0]}
	return nil
}
