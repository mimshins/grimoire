package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"reflect"

	jsonv1 "encoding/json"
)

// How the order service reads JSON halfway through the move. Everything is as
// in v1, except for what has been flipped.
var reading = json.JoinOptions(
	jsonv1.DefaultOptionsV1(),
	jsontext.AllowDuplicateNames(false),
	jsontext.AllowInvalidUTF8(false),
)

// The flip we think about next.
var readingNext = json.JoinOptions(reading,
	json.MatchCaseInsensitiveNames(false),
)

// decode answers with the options of today, and reports when those of tomorrow
// would have given something else.
func decode[T any](body []byte, report func(reflect.Type, error)) (T, error) {
	var now, next T
	err := json.Unmarshal(body, &now, reading)
	nextErr := json.Unmarshal(body, &next, readingNext)
	if (err == nil) != (nextErr == nil) || !reflect.DeepEqual(now, next) {
		report(reflect.TypeFor[T](), nextErr)
	}
	return now, err
}

// How it writes JSON at the end of the move. Everything is as in v2, except for
// what follows.
var writing = json.JoinOptions(
	json.FormatNilSliceAsNull(true), // the kitchen tablets compare with null
	json.Deterministic(true),        // the response cache compares bytes
)
