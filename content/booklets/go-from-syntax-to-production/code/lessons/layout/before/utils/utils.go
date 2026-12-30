//go:build broken

// Package utils contains common utilities.
package utils

import (
	"log"
	"math"
	"os"
	"strconv"
	"strings"
)

// DatabaseURL is where Dispatch keeps its data.
var DatabaseURL string

func init() {
	DatabaseURL = os.Getenv("DATABASE_URL")
	if DatabaseURL == "" {
		log.Fatal("DATABASE_URL is not set")
	}
}

// ParsePoint reads "52.0907,5.1214".
func ParsePoint(s string) (lat, lon float64, err error) {
	a, b, _ := strings.Cut(s, ",")
	if lat, err = strconv.ParseFloat(a, 64); err != nil {
		return 0, 0, err
	}
	lon, err = strconv.ParseFloat(b, 64)
	return lat, lon, err
}

// Meters returns the distance between two points in the city.
func Meters(lat1, lon1, lat2, lon2 float64) int {
	const perDegree = 111_195
	north := (lat2 - lat1) * perDegree
	east := (lon2 - lon1) * perDegree * math.Cos(lat1*math.Pi/180)
	return int(math.Round(math.Hypot(north, east)))
}
