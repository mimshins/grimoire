// The city measures in meters east and north of the town hall.
typedef struct { double east, north; } grid_point;
typedef struct { double lat, lng; } degree_point;

// Converts n points. Returns 0, or -1 with errno set to EDOM and nothing
// promised about out, if a point is more than 20 km away.
int grid_to_degrees(const grid_point *in, degree_point *out, int n);
