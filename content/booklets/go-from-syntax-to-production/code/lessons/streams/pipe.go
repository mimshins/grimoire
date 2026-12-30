package streams

import "io"

// ExportReader returns the export of the log src as a stream. The caller must
// close it, also when it stops reading early.
func ExportReader(src io.Reader) io.ReadCloser {
	pr, pw := io.Pipe()
	go func() {
		_, err := Export(pw, src)
		pw.CloseWithError(err) // when err is nil, the reader gets io.EOF
	}()
	return pr
}
