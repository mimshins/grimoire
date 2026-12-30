package httpx

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"

	"example.com/money/v2"
)

// bodyError is a request body that could not be read. Its message is for the
// caller. The cause names Go types, so it is only for our log.
type bodyError struct {
	message string
	cause   error
}

func (e *bodyError) Error() string { return ErrBadRequest.Error() + ": " + e.message }

// Unwrap keeps both the kind of error and the cause matchable.
func (e *bodyError) Unwrap() []error { return []error{ErrBadRequest, e.cause} }

// explain says what is wrong with a body, in words for the person who sent it.
func explain(err error) string {
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return "the body is too large"
	}
	if e, ok := errors.AsType[*json.SemanticError](err); ok {
		field := string(e.JSONPointer)
		switch {
		case errors.Is(e.Err, json.ErrUnknownName):
			return field + " is not a field we know"
		case field == "":
			field = "the body"
		}
		return fmt.Sprintf("%s must be %s", field, expected(e.GoType))
	}
	if e, ok := errors.AsType[*jsontext.SyntacticError](err); ok {
		if errors.Is(e.Err, jsontext.ErrDuplicateName) {
			return string(e.JSONPointer) + " appears twice"
		}
		if e.ByteOffset == 0 && errors.Is(e.Err, io.ErrUnexpectedEOF) {
			return "the body is empty"
		}
		return fmt.Sprintf("the body is not valid JSON near byte %d", e.ByteOffset)
	}
	return "cannot read the body"
}

// expected describes in JSON words what a value of type t is read from.
func expected(t reflect.Type) string {
	if t == reflect.TypeFor[money.Amount]() {
		return `an amount such as "38.50 EUR"`
	}
	if t == nil {
		return "something else"
	}
	switch t.Kind() {
	case reflect.Bool:
		return "true or false"
	case reflect.Int, reflect.Int64:
		return "a whole number"
	case reflect.Float64:
		return "a number"
	case reflect.String:
		return "a string"
	case reflect.Struct:
		return "an object"
	}
	return "something else"
}
