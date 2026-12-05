package debridfake_test

import (
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/davepintodev/marquee/internal/debridfake"
)

func TestAResponseReadToTheEndIsNoLongerStreaming(t *testing.T) {
	s := debridfake.New()
	t.Cleanup(s.Close)
	url := s.Add("a.mkv", debridfake.File{Data: debridfake.MKV(100 << 10), Pace: 50 * time.Millisecond})
	resp, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		t.Fatal(err)
	}
	if n := s.Streaming(); n != 0 {
		t.Errorf("%d responses still streaming after the client read the whole body", n)
	}
}
