#include <errno.h>
#include "citygrid.h"

int grid_to_degrees(const grid_point *in, degree_point *out, int n) {
	for (int i = 0; i < n; i++) {
		double e = in[i].east, w = in[i].north;
		if (!(e > -20000 && e < 20000 && w > -20000 && w < 20000)) {
			errno = EDOM;
			return -1;
		}
		out[i].lat = 52.0907 + w / 111195.0;
		out[i].lng = 5.1214 + e / 68317.0;
	}
	return 0;
}
