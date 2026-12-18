package web

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/png"
	"os"
	"regexp"
	"strings"
	"testing"
)

func read(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func pngSize(t *testing.T, name string) (int, int) {
	t.Helper()
	cfg, err := png.DecodeConfig(bytes.NewReader(read(t, name)))
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	return cfg.Width, cfg.Height
}

func TestPageLinksTheIconSet(t *testing.T) {
	t.Parallel()
	html := string(read(t, "index.html"))
	for _, want := range []string{
		`rel="icon" href="/favicon.svg" type="image/svg+xml"`,
		`rel="icon" href="/favicon.ico" sizes="32x32"`,
		`rel="apple-touch-icon" href="/apple-touch-icon.png"`,
		`rel="manifest" href="/manifest.webmanifest"`,
		`name="theme-color" content="#0b0b0f"`,
	} {
		if !strings.Contains(html, want) {
			t.Errorf("index.html lacks %s", want)
		}
	}
}

func TestIconPNGsHaveTheirSizes(t *testing.T) {
	t.Parallel()
	for name, side := range map[string]int{
		"public/apple-touch-icon.png": 180,
		"public/icon-192.png":         192,
		"public/icon-512.png":         512,
	} {
		if w, h := pngSize(t, name); w != side || h != side {
			t.Errorf("%s is %dx%d, want %dx%d", name, w, h, side, side)
		}
	}
}

func TestFaviconICOHoldsA32pxImage(t *testing.T) {
	t.Parallel()
	b := read(t, "public/favicon.ico")
	if len(b) < 6 || binary.LittleEndian.Uint16(b[0:2]) != 0 || binary.LittleEndian.Uint16(b[2:4]) != 1 {
		t.Fatal("favicon.ico is not an ICO file")
	}
	n := int(binary.LittleEndian.Uint16(b[4:6]))
	found := false
	for i := range n {
		e := b[6+16*i : 6+16*(i+1)]
		if e[0] == 32 && e[1] == 32 {
			found = true
		}
	}
	if !found {
		t.Fatal("favicon.ico has no 32x32 image")
	}
}

func TestManifestDescribesTheApp(t *testing.T) {
	t.Parallel()
	var m struct {
		Name            string `json:"name"`
		BackgroundColor string `json:"background_color"`
		ThemeColor      string `json:"theme_color"`
		Display         string `json:"display"`
		Icons           []struct {
			Src   string `json:"src"`
			Sizes string `json:"sizes"`
			Type  string `json:"type"`
		} `json:"icons"`
	}
	if err := json.Unmarshal(read(t, "public/manifest.webmanifest"), &m); err != nil {
		t.Fatal(err)
	}
	if m.Name != "marquee" || m.BackgroundColor != "#0b0b0f" || m.ThemeColor != "#0b0b0f" {
		t.Errorf("name/background/theme = %q %q %q", m.Name, m.BackgroundColor, m.ThemeColor)
	}
	if m.Display != "standalone" {
		t.Errorf("display = %q, want standalone", m.Display)
	}
	got := map[string]string{}
	for _, i := range m.Icons {
		got[i.Sizes] = i.Src
		if i.Type != "image/png" {
			t.Errorf("icon %s type = %q", i.Src, i.Type)
		}
	}
	if got["192x192"] != "/icon-192.png" || got["512x512"] != "/icon-512.png" {
		t.Errorf("icons = %v, want 192 and 512 PNGs", got)
	}
}

func TestLogoSVGsAreOutlined(t *testing.T) {
	t.Parallel()
	amber := regexp.MustCompile(`(?i)#ffb547`)
	for _, name := range []string{"public/wordmark.svg", "public/icon.svg", "public/favicon.svg"} {
		s := string(read(t, name))
		for _, bad := range []string{"<text", "font-family", "@font-face", "<image"} {
			if strings.Contains(s, bad) {
				t.Errorf("%s contains %s", name, bad)
			}
		}
		if !strings.Contains(s, "<path") || !amber.MatchString(s) {
			t.Errorf("%s lacks outlined paths or the amber dot", name)
		}
	}
}

func icoImage(t *testing.T, side int) image.Image {
	t.Helper()
	b := read(t, "public/favicon.ico")
	n := int(binary.LittleEndian.Uint16(b[4:6]))
	for i := range n {
		e := b[6+16*i : 6+16*(i+1)]
		if int(e[0]) != side {
			continue
		}
		size := binary.LittleEndian.Uint32(e[8:12])
		off := binary.LittleEndian.Uint32(e[12:16])
		img, err := png.Decode(bytes.NewReader(b[off : off+size]))
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	t.Fatalf("favicon.ico has no %dx%d image", side, side)
	return nil
}

func TestSmallestIconDotIsSeparatedFromTheRing(t *testing.T) {
	t.Parallel()
	for _, side := range []int{16} {
		img := icoImage(t, side)
		light := func(x, y int) bool {
			r, g, b, _ := img.At(x, y).RGBA()
			return r>>8 >= 150 && g>>8 >= 150 && b>>8 >= 150
		}
		amber := func(x, y int) bool {
			r, g, b, _ := img.At(x, y).RGBA()
			return r>>8 >= 200 && g>>8 >= 140 && b>>8 < 120
		}
		dots := 0
		for y := range side {
			for x := range side {
				if !amber(x, y) {
					continue
				}
				dots++
				// Like at the larger sizes, the Q's tail may touch the dot from below.
				for dy := -1; dy <= 0; dy++ {
					for dx := -1; dx <= 1; dx++ {
						nx, ny := x+dx, y+dy
						if nx >= 0 && ny >= 0 && nx < side && ny < side && light(nx, ny) {
							t.Errorf("%dpx icon: amber pixel (%d,%d) touches the ring at (%d,%d)", side, x, y, nx, ny)
						}
					}
				}
			}
		}
		if dots == 0 {
			t.Errorf("%dpx icon has no amber dot", side)
		}
	}
}

func TestHomeLinkPassesThePageColourToTheWordmark(t *testing.T) {
	t.Parallel()
	m := regexp.MustCompile(`(?s)\n\.mark \{(.*?)\}`).FindSubmatch(read(t, "src/styles.css"))
	if m == nil {
		t.Fatal("styles.css has no .mark rule")
	}
	for _, want := range []string{"color: inherit;", "text-decoration: none;"} {
		if !strings.Contains(string(m[1]), want) {
			t.Errorf(".mark rule lacks %q: the wordmark letters would take the browser's link colour", want)
		}
	}
}
