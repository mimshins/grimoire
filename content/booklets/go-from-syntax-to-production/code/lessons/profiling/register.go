package profiling

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"strconv"
)

// Courier is an entry of the register.
type Courier struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

// Couriers makes up everybody in the register.
func Couriers() []Courier {
	known := map[int]string{212: "Wim Dekker", 217: "Noor"}
	all := make([]Courier, couriers)
	for i := range all {
		id := firstCourier + i
		name, ok := known[id]
		if !ok {
			name = "Courier " + strconv.Itoa(id)
		}
		all[i] = Courier{id, name}
	}
	return all
}

// RemoteRegister asks the courier register over HTTP.
type RemoteRegister struct {
	URL    string
	Client *http.Client
}

// Name returns the name of one courier.
func (r RemoteRegister) Name(ctx context.Context, courier int) (string, error) {
	var c Courier
	err := r.get(ctx, "/couriers/"+strconv.Itoa(courier), &c)
	return c.Name, err
}

// All returns the names of all couriers.
func (r RemoteRegister) All(ctx context.Context) (map[int]string, error) {
	var all []Courier
	if err := r.get(ctx, "/couriers", &all); err != nil {
		return nil, err
	}
	names := make(map[int]string, len(all))
	for _, c := range all {
		names[c.ID] = c.Name
	}
	return names, nil
}

func (r RemoteRegister) get(ctx context.Context, path string, into any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.URL+path, nil)
	if err != nil {
		return fmt.Errorf("asking the register: %w", err)
	}
	res, err := r.Client.Do(req)
	if err != nil {
		return fmt.Errorf("asking the register: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("asking the register for %s: %s", path, res.Status)
	}
	if err := json.UnmarshalRead(res.Body, into); err != nil {
		return fmt.Errorf("reading %s from the register: %w", path, err)
	}
	return nil
}
