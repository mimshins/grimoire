// Broken on purpose: ../geo doesn't exist. See chapter 11.
module example.com/friday

go 1.27.5

require example.com/geo v1.4.0

require example.com/units v1.1.0 // indirect

replace example.com/geo => ../geo
