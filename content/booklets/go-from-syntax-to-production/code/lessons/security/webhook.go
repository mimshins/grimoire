package security

import (
	"crypto/hmac"
	"crypto/sha256"
)

// Tag proves that whoever made it knew key and had exactly this body.
func Tag(key, body []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(body) // a hash never returns an error
	return mac.Sum(nil)
}

// Authentic reports whether tag belongs to body.
func Authentic(key, body, tag []byte) bool {
	return hmac.Equal(Tag(key, body), tag)
}
