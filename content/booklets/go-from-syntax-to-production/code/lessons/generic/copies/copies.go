// Package copies has three versions of one function. One of them is wrong.
package copies

// Zone is a part of the city.
type Zone string

func containsString(list []string, want string) bool {
	for _, have := range list {
		if have == want {
			return true
		}
	}
	return false
}

func containsZone(zones []Zone, want Zone) bool {
	for _, zone := range zones {
		if zone == want {
			return true
		}
	}
	return false
}

func containsInt(list []int, want int) bool {
	for have := range list {
		if have == want {
			return true
		}
	}
	return false
}
