// Needs the shelf of chapter 11 (../shelf). Doesn't build without it.
module example.com/kiosk

go 1.26.0

toolchain go1.27.5

godebug urlstrictcolons=0

tool golang.org/x/tools/cmd/stringer

ignore ./web/node_modules

require example.com/zones v1.1.0

require (
	example.com/geo v1.4.0 // indirect
	example.com/units v1.2.0 // indirect
	golang.org/x/mod v0.44.0 // indirect
	golang.org/x/sync v0.25.0 // indirect
	golang.org/x/tools v0.54.0 // indirect
)

exclude example.com/geo v1.5.0 // Mixes up latitude and longitude.

// Rounds to the nearest meter. Remove when geo has it too.
replace example.com/geo v1.4.0 => example.com/kofi/geo v1.4.1

retract v0.3.0 // Published from the wrong branch.
