module example.com/caller

go 1.27.0

replace example.com/zones => ../library

require (
	example.com/zones v0.0.0-00010101000000-000000000000
	golang.org/x/sync v0.22.0
)
