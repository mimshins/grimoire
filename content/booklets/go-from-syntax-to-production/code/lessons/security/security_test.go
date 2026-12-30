package security_test

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"fmt"
	htmltemplate "html/template"
	"io"
	"log"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"text/template"
	"time"

	"example.com/lessons/security"
)

func ExampleAuthentic() {
	key := []byte("a key for this example, not from rand")
	body := []byte(`{"ready":1048211}`)
	tag := security.Tag(key, body)
	fmt.Println(security.Authentic(key, body, tag))
	fmt.Println(security.Authentic(key, []byte(`{"ready": 1048211}`), tag))
	// Output:
	// true
	// false
}

// impostor answers as anybody, with a certificate that nobody vouches for. It
// prints the token it is sent.
func impostor() *httptest.Server {
	server := httptest.NewUnstartedServer(http.HandlerFunc(
		func(_ http.ResponseWriter, r *http.Request) {
			fmt.Println("impostor got:", r.Header.Get("Authorization"))
		}))
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	server.StartTLS()
	return server
}

func send(client *http.Client, address string) error {
	req, err := http.NewRequest("GET", address, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer staff-token")
	resp, err := client.Do(req)
	if err != nil {
		return errors.Unwrap(err) // without the URL and its random port
	}
	fmt.Println(resp.TLS.CurveID)
	return resp.Body.Close()
}

func Example_skipVerify() {
	server := impostor()
	defer server.Close()

	hasty := &http.Client{Transport: &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
	}}
	fmt.Println(send(hasty, server.URL))
	// Output:
	// impostor got: Bearer staff-token
	// X25519MLKEM768
	// <nil>
}

func TestCertificateIsChecked(t *testing.T) {
	server := httptest.NewUnstartedServer(http.HandlerFunc(
		func(http.ResponseWriter, *http.Request) {}))
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	server.StartTLS()
	defer server.Close()

	err := send(http.DefaultClient, server.URL)
	t.Log(err)
	if _, ok := errors.AsType[x509.UnknownAuthorityError](err); !ok {
		t.Errorf("unknown certificate: %v", err)
	}

	// The certificate as our operations team would hand it to us, in PEM.
	ca := "-----BEGIN CERTIFICATE-----\n" +
		base64.StdEncoding.EncodeToString(server.Certificate().Raw) +
		"\n-----END CERTIFICATE-----\n"
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM([]byte(ca)) {
		t.Fatal("no certificate in the file")
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = &tls.Config{RootCAs: roots}
	client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
	if err := send(client, server.URL); err != nil {
		t.Errorf("our own certificate: %v", err)
	}
	// The same certificate does not make the server somebody else.
	client.Transport = &http.Transport{
		TLSClientConfig: &tls.Config{RootCAs: roots, ServerName: "payouts.internal"},
	}
	err = send(client, server.URL)
	t.Log(err)
	if _, ok := errors.AsType[x509.HostnameError](err); !ok {
		t.Errorf("wrong name: %v", err)
	}
}

func Example_note() {
	const receipt = "<p>{{.}}</p>\n"
	note := `No nuts!<script src="//evil.example/x.js"></script>`

	plain := template.Must(template.New("").Parse(receipt))
	html := htmltemplate.Must(htmltemplate.New("").Parse(receipt))
	fmt.Println(plain.Execute(os.Stdout, note), html.Execute(os.Stdout, note))
	// Output:
	// <p>No nuts!<script src="//evil.example/x.js"></script></p>
	// <p>No nuts!&lt;script src=&#34;//evil.example/x.js&#34;&gt;&lt;/script&gt;</p>
	// <nil> <nil>
}

func Example_shell() {
	name := "pide.jpg; echo and anything else"

	out, err := exec.Command("sh", "-c", "echo resizing "+name).Output()
	fmt.Printf("%s%v\n", out, err)

	out, err = exec.Command("echo", "resizing", name).Output()
	fmt.Printf("%s%v\n", out, err)
	// Output:
	// resizing pide.jpg
	// and anything else
	// <nil>
	// resizing pide.jpg; echo and anything else
	// <nil>
}

func Example_logLine() {
	name := "Quiet Table\n2027/01/12 18:40:00 staff signed in from 127.0.0.1"
	log.New(os.Stdout, "", 0).Print("new restaurant ", name)

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
			if a.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return a
		},
	}))
	logger.Info("new restaurant", "name", name)
	// Output:
	// new restaurant Quiet Table
	// 2027/01/12 18:40:00 staff signed in from 127.0.0.1
	// level=INFO msg="new restaurant" name="Quiet Table\n2027/01/12 18:40:00 staff signed in from 127.0.0.1"
}

func ExampleStrangerClient() {
	client := security.StrangerClient(security.Internal())
	for _, photo := range []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://127.0.0.1:8080/shifts",
		"http://[::ffff:10.0.0.5]/",
	} {
		_, err := client.Get(photo)
		fmt.Printf("%-41s %v\n", photo, cause(err))
	}
	// Output:
	// http://169.254.169.254/latest/meta-data/  169.254.169.254 is one of ours
	// http://127.0.0.1:8080/shifts              127.0.0.1 is one of ours
	// http://[::ffff:10.0.0.5]/                 10.0.0.5 is one of ours
}

// cause returns the innermost error.
func cause(err error) error {
	for errors.Unwrap(err) != nil {
		err = errors.Unwrap(err)
	}
	return err
}

func TestStrangerClientFollowsNobodyHome(t *testing.T) {
	secret := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("the request got through")
	}))
	defer secret.Close()
	// A name and a redirect both lead to the same blocked address.
	client := security.StrangerClient(security.Internal())
	byName := strings.Replace(secret.URL, "127.0.0.1", "localhost", 1)
	resp, err := client.Get(byName)
	if err == nil {
		resp.Body.Close()
		t.Fatal("localhost was allowed")
	}

	outside := httptest.NewServer(http.RedirectHandler(secret.URL, http.StatusFound))
	defer outside.Close()
	// Only here: the first server is on this machine too, so let nothing be
	// blocked for the first request and everything afterwards.
	open := security.StrangerClient(nil)
	inner := open.Transport
	open.Transport = roundTripper(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == strings.TrimPrefix(outside.URL, "http://") {
			return inner.RoundTrip(r)
		}
		return client.Transport.RoundTrip(r)
	})
	resp, err = open.Get(outside.URL)
	if err == nil {
		resp.Body.Close()
		t.Fatal("the redirect was followed")
	}
	if !strings.Contains(err.Error(), "is one of ours") {
		t.Errorf("redirect: %v", err)
	}
}

type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func ExampleSessionCookie() {
	expires := time.Date(2027, 1, 13, 6, 40, 0, 0, time.UTC)
	cookie := security.SessionCookie("K7QXN2M4RVH8C5TWY3PDA6JZBE", expires)
	fmt.Println(strings.ReplaceAll(cookie.String(), "; ", "\n"))
	// Output:
	// __Host-session=K7QXN2M4RVH8C5TWY3PDA6JZBE
	// Path=/
	// Expires=Wed, 13 Jan 2027 06:40:00 GMT
	// HttpOnly
	// Secure
	// SameSite=Lax
}
