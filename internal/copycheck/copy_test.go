// Package copycheck holds the test that keeps retired words out of the text
// the server shows to users.
package copycheck

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// retired is the glossary's "Retire" column. A bare lowercase word such as
// "stalled" is a state value or a JSON name, so only text with a capital
// letter or a space in it is checked.
var retired = map[string]*regexp.Regexp{
	"blocklisted":          regexp.MustCompile(`(?i)blocklist`),
	"grab":                 regexp.MustCompile(`(?i)\bgrab(s|bed|bing)?\b`),
	"dropped":              regexp.MustCompile(`(?i)\bdropped\b`),
	"unusable":             regexp.MustCompile(`(?i)\bunusable\b`),
	"Stalled":              regexp.MustCompile(`(?i)\bstalled\b`),
	"Caching":              regexp.MustCompile(`(?i)\bcaching\b`),
	"Dry-run":              regexp.MustCompile(`(?i)dry-run`),
	"Imported":             regexp.MustCompile(`(?i)\bimported\b`),
	"Moving it in":         regexp.MustCompile(`(?i)moving it in`),
	"Read only":            regexp.MustCompile(`(?i)read[ -]only`),
	"atomic":               regexp.MustCompile(`(?i)\batomic`),
	"token":                regexp.MustCompile(`(?i)(^|[^I] |[^P]I )token\b|^token\b`),
	"Something went wrong": regexp.MustCompile(`(?i)something went wrong`),
	"missing episodes":     regexp.MustCompile(`(?i)\d+ missing\b|%d missing`),
	"marquee as the actor": regexp.MustCompile(`(?i)\bmarquee (will|cannot|can't|stops|has|keeps|searches|chooses|answered|sent|left|learned)\b|(refused|rate-limiting) marquee`),
}

var code = regexp.MustCompile(`^[a-z0-9_.:/{}#$@%-]+$`)

var sql = regexp.MustCompile(`(?i)^\s*(select|insert|update|delete|create|alter|drop|with|pragma)\b|\b(from|into|table|where)\b.*\b(blocklist|downloads)\b|^state IN \(`)

var route = regexp.MustCompile(`^(GET|POST|PUT|PATCH|DELETE) /`)

// allowed is text that has to say a retired word for a technical reason.
var allowed = map[string]bool{
	`MediaBrowser Token="`: true,
}

func isCode(s string) bool {
	if strings.HasPrefix(s, "/") && !strings.ContainsAny(s, " \t\n") {
		return true
	}
	if strings.HasSuffix(s, ".") {
		return false
	}
	words := strings.Fields(s)
	if len(words) == 1 {
		return code.MatchString(words[0])
	}
	for _, w := range words {
		if !code.MatchString(w) || !strings.ContainsAny(w, "-_./:{}") {
			return false
		}
	}
	return true
}

func check(where, text string, found *[]string) {
	text = strings.Join(strings.Fields(text), " ")
	if text == "" || isCode(text) || sql.MatchString(text) || route.MatchString(text) || allowed[text] || strings.HasPrefix(text, "json:") {
		return
	}
	for name, re := range retired {
		if re.MatchString(text) {
			*found = append(*found, where+" ["+name+"] "+text)
		}
	}
}

func TestNoRetiredWordIsShownToUsers(t *testing.T) {
	t.Parallel()
	var found []string
	err := filepath.WalkDir("..", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			// The fakes of the outside world, and the contract checker, are test rigs.
			if n := d.Name(); n == "copycheck" || n == "apitest" || n == "fakeart" || (strings.HasSuffix(n, "fake") && n != "fake") {
				return filepath.SkipDir
			}
			return nil
		}
		switch {
		case strings.HasSuffix(p, ".go") && !strings.HasSuffix(p, "_test.go"):
			fset := token.NewFileSet()
			f, err := parser.ParseFile(fset, p, nil, 0)
			if err != nil {
				return err
			}
			ast.Inspect(f, func(n ast.Node) bool {
				if _, ok := n.(*ast.ImportSpec); ok {
					return false
				}
				if l, ok := n.(*ast.BasicLit); ok && l.Kind == token.STRING {
					s, _ := strconv.Unquote(l.Value)
					check(p+":"+strconv.Itoa(fset.Position(l.Pos()).Line), s, &found)
				}
				return true
			})
		case strings.HasSuffix(p, ".json") && strings.Contains(p, "fixtures"):
			raw, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			var v any
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			var walk func(any)
			walk = func(v any) {
				switch v := v.(type) {
				case string:
					check(p, v, &found)
				case []any:
					for _, e := range v {
						walk(e)
					}
				case map[string]any:
					for _, e := range v {
						walk(e)
					}
				}
			}
			walk(v)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(found) > 0 {
		t.Errorf("retired words in user-facing text:\n%s", strings.Join(found, "\n"))
	}
}

func TestARetiredWordIsCaughtAloneHyphenatedOrWithAFullStop(t *testing.T) {
	t.Parallel()
	for text, want := range map[string]string{
		"Dry-run":                     "Dry-run",
		"Read-only":                   "Read only",
		"Stalled.":                    "Stalled",
		"Imported.":                   "Imported",
		"dry-run is on":               "Dry-run",
		"Its release is blocklisted.": "blocklisted",
	} {
		var found []string
		check("x", text, &found)
		if len(found) != 1 || !strings.Contains(found[0], "["+want+"]") {
			t.Errorf("%q: %v, want %q", text, found, want)
		}
	}
	for _, text := range []string{"stalled", "caching", "api_token", "sync/atomic", "/api/titles/{id}/releases/{releaseId}/grab", "json:\"stalled\""} {
		var found []string
		check("x", text, &found)
		if len(found) != 0 {
			t.Errorf("%q is code, not copy: %v", text, found)
		}
	}
}
