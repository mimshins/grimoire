package encoding

import (
	"encoding/json/v2"
	"fmt"
	"strings"
)

// say prints an error of encoding/json/v2, whose wording changes on purpose
// between "cannot" and "unable to" from one run to the next.
func say(err error) {
	fmt.Println(strings.Replace(err.Error(), "unable to", "cannot", 1))
}

// show prints v as JSON.
func show(v any, opts ...json.Options) {
	data, err := json.Marshal(v, opts...)
	if err != nil {
		say(err)
		return
	}
	fmt.Println(string(data))
}
