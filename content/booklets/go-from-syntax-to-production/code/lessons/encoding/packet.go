package encoding

import (
	"encoding/binary"
	"fmt"
	"time"
)

const packetSize = 16

// parsePacket reads what the tracker on a bike sends every ten seconds.
func parsePacket(p []byte) (report, error) {
	if len(p) != packetSize {
		return report{}, fmt.Errorf("packet of %d bytes, want %d", len(p), packetSize)
	}
	return report{
		Courier: int64(binary.BigEndian.Uint32(p[0:4])),
		At:      time.Unix(int64(binary.BigEndian.Uint32(p[4:8])), 0).UTC(),
		Lat:     float64(int32(binary.BigEndian.Uint32(p[8:12]))) / 1e6,
		Lng:     float64(int32(binary.BigEndian.Uint32(p[12:16]))) / 1e6,
	}, nil
}
