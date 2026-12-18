package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func checkRepo(t *testing.T) (repo, stubDir, logPath string) {
	t.Helper()
	repo = t.TempDir()
	files := map[string]string{
		"go.mod":                        "module example.invalid/check\n\ngo 1.27\n",
		"Makefile":                      "check:\n\t@true\n",
		".github/workflows/ci.yml":      "name: ci\n",
		"README.md":                     "# check\n",
		"cmd/app/main.go":               "package main\n\nimport \"example.invalid/check/internal/app\"\n\nfunc main() { app.Run() }\n",
		"internal/app/app.go":           "package app\n\nimport \"example.invalid/check/internal/lib\"\n\nfunc Run() { lib.Hello() }\n",
		"internal/lib/lib.go":           "package lib\n\nfunc Hello() {}\n",
		"internal/lib/lib_test.go":      "package lib\n\nimport \"testing\"\n\nfunc TestHello(t *testing.T) { Hello() }\n",
		"internal/other/other.go":       "package other\n\nfunc Other() {}\n",
		"internal/audit/audit_test.go":  "package audit_test\n\nimport (\n\t\"testing\"\n\n\t\"example.invalid/check/internal/app\"\n)\n\nfunc TestAudit(t *testing.T) { app.Run() }\n",
		"internal/fake/fixtures/a.json": "{}\n",
		"api/openapi.yaml":              "openapi: 3.1.0\n",
		"api/embed.go":                  "package api\n\nimport _ \"embed\"\n\n//go:embed openapi.yaml\nvar Spec []byte\n",
		"web/embed.go":                  "package web\n",
		"web/src/App.tsx":               "export function App() {\n  return null;\n}\n",
		"web/e2e/a.spec.ts":             "import { test } from \"./fixtures\";\n\ntest(\"a\", () => {});\n",
		"web/e2e/fixtures.ts":           "export const test = {};\n",
		"web/package.json":              "{}\n",
		"web/pnpm-lock.yaml":            "lockfileVersion: 9\n",
	}
	for name, body := range files {
		path := filepath.Join(repo, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, args := range [][]string{
		{"init", "-q", "-b", "main"},
		{"add", "-A"},
		{"-c", "user.name=Check", "-c", "user.email=check@example.invalid", "commit", "-q", "-m", "init"},
		{"update-ref", "refs/remotes/origin/main", "HEAD"},
	} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}

	stubDir = t.TempDir()
	stub := "#!/usr/bin/env bash\nprintf '%s\\n' \"$*\" >> \"$MAKE_LOG\"\n"
	if err := os.WriteFile(filepath.Join(stubDir, "make"), []byte(stub), 0o755); err != nil {
		t.Fatal(err)
	}
	logPath = filepath.Join(t.TempDir(), "make.log")
	return repo, stubDir, logPath
}

func changeFile(t *testing.T, repo, name, body string) {
	t.Helper()
	path := filepath.Join(repo, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func runCheck(t *testing.T, repo, stubDir, logPath string, focus ...string) (out, log string) {
	t.Helper()
	script, err := filepath.Abs(filepath.Join("..", "..", "scripts", "check.sh"))
	if err != nil {
		t.Fatal(err)
	}
	args := append([]string{script}, focus...)
	cmd := exec.Command("bash", args...)
	cmd.Dir = repo
	cmd.Env = append(os.Environ(),
		"PATH="+stubDir+":"+os.Getenv("PATH"),
		"MAKE_LOG="+logPath,
	)
	combined, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("check failed: %v\n%s", err, combined)
	}
	b, err := os.ReadFile(logPath)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return string(combined), string(b)
}

func TestCheckGoChangeRunsAffectedPackagesAndDependents(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "internal/lib/lib.go", "package lib\n\nfunc Hello() {}\n\nfunc Extra() {}\n")
	changeFile(t, repo, "internal/lib/extra.go", "package lib\n\nfunc New() {}\n")
	out, log := runCheck(t, repo, stub, logPath)
	for _, want := range []string{
		"go-format-check",
		"lint GO_PKGS=./cmd/app ./internal/app ./internal/audit ./internal/lib",
		"test GO_PKGS=./cmd/app ./internal/app ./internal/audit ./internal/lib",
		"build smokeserve",
	} {
		if !strings.Contains(log, want) {
			t.Errorf("log lacks %q:\n%s", want, log)
		}
	}
	for _, unwanted := range []string{"internal/other", "web-format-check", "web-typecheck", "web-lint", "web-test", "web-api-check", "playwright"} {
		if strings.Contains(log, unwanted) {
			t.Errorf("log runs unrelated %q:\n%s", unwanted, log)
		}
	}
	for _, want := range []string{"internal/lib/lib.go", "internal/lib/extra.go", "dependents"} {
		if !strings.Contains(out, want) {
			t.Errorf("output does not say why it chose %q:\n%s", want, out)
		}
	}
}

func TestCheckGoTestOnlyChangeSkipsDependents(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "internal/lib/lib_test.go", "package lib\n\nimport \"testing\"\n\nfunc TestHello(t *testing.T) { Hello() }\n\nfunc TestMore(t *testing.T) {}\n")
	_, log := runCheck(t, repo, stub, logPath)
	if !strings.Contains(log, "test GO_PKGS=./internal/lib\n") {
		t.Errorf("test-only change did not limit itself to the package:\n%s", log)
	}
	if strings.Contains(log, "./internal/app") || strings.Contains(log, "./cmd/app") || strings.Contains(log, "./internal/audit") {
		t.Errorf("test-only change ran dependents:\n%s", log)
	}
}

func TestCheckWebChangeRunsWebTrack(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "web/src/App.tsx", "export function App() {\n  return <div />;\n}\n")
	out, log := runCheck(t, repo, stub, logPath)
	for _, want := range []string{"web-format-check", "web-typecheck", "web-lint", "web-test", "build smokeserve"} {
		if !strings.Contains(log, want) {
			t.Errorf("log lacks %q:\n%s", want, log)
		}
	}
	for _, unwanted := range []string{"go-format-check", "test GO_PKGS", "web-api-check", "playwright"} {
		if strings.Contains(log, unwanted) {
			t.Errorf("log runs unrelated %q:\n%s", unwanted, log)
		}
	}
	if !strings.Contains(out, "web/src/App.tsx") {
		t.Errorf("output does not name the web change:\n%s", out)
	}
}

func TestCheckOpenAPIChangeRunsContractAndAPITypes(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "api/openapi.yaml", "openapi: 3.1.0\ninfo:\n  title: check\n")
	out, log := runCheck(t, repo, stub, logPath)
	for _, want := range []string{"test GO_PKGS=./internal/fake", "web-api-check"} {
		if !strings.Contains(log, want) {
			t.Errorf("log lacks %q:\n%s", want, log)
		}
	}
	for _, unwanted := range []string{"go-format-check", "web-typecheck", "web-test", "build"} {
		if strings.Contains(log, unwanted) {
			t.Errorf("log runs unrelated %q:\n%s", unwanted, log)
		}
	}
	if !strings.Contains(out, "api/openapi.yaml") {
		t.Errorf("output does not name the API change:\n%s", out)
	}
}

func TestCheckE2ESpecChangeRunsThatSpec(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "web/e2e/a.spec.ts", "import { test } from \"./fixtures\";\n\ntest(\"a\", () => {});\n// edited\n")
	out, log := runCheck(t, repo, stub, logPath)
	for _, want := range []string{"build smokeserve", "playwright PLAYWRIGHT_ARGS=e2e/a.spec.ts"} {
		if !strings.Contains(log, want) {
			t.Errorf("log lacks %q:\n%s", want, log)
		}
	}
	for _, unwanted := range []string{"go-format-check", "web-typecheck", "web-test", "web-lint"} {
		if strings.Contains(log, unwanted) {
			t.Errorf("log runs unrelated %q:\n%s", unwanted, log)
		}
	}
	if !strings.Contains(out, "web/e2e/a.spec.ts") {
		t.Errorf("output does not name the spec:\n%s", out)
	}
}

func TestCheckFallsBackToTheGateWhenItCannotTell(t *testing.T) {
	t.Parallel()
	for _, path := range []string{
		"go.mod",
		"web/pnpm-lock.yaml",
		"Makefile",
		".github/workflows/ci.yml",
		"internal/fake/fixtures/a.json",
		"web/e2e/fixtures.ts",
		"README.md",
	} {
		t.Run(path, func(t *testing.T) {
			repo, stub, logPath := checkRepo(t)
			changeFile(t, repo, path, "changed\n")
			out, log := runCheck(t, repo, stub, logPath)
			if got := strings.TrimSpace(log); got != "gate" {
				t.Errorf("make calls = %q, want the full gate only", got)
			}
			if !strings.Contains(out, path) {
				t.Errorf("output does not name %q as the reason:\n%s", path, out)
			}
		})
	}
}

func TestCheckFocusRunsOneTestOrSpec(t *testing.T) {
	t.Parallel()
	t.Run("go test", func(t *testing.T) {
		repo, stub, logPath := checkRepo(t)
		changeFile(t, repo, "internal/lib/lib.go", "package lib\n\nfunc Hello() {}\n\nfunc Extra() {}\n")
		out, log := runCheck(t, repo, stub, logPath, "TestHello")
		if !strings.Contains(log, "test GO_PKGS=./cmd/app ./internal/app ./internal/audit ./internal/lib GO_TEST_ARGS='-run=TestHello'") {
			t.Errorf("focused go test not limited to the affected packages:\n%s", log)
		}
		for _, unwanted := range []string{"go-format-check", "lint", "web-", "build", "playwright"} {
			if strings.Contains(log, unwanted) {
				t.Errorf("focus ran %q:\n%s", unwanted, log)
			}
		}
		if !strings.Contains(out, "TestHello") {
			t.Errorf("output does not name the focus:\n%s", out)
		}
	})
	t.Run("go test with no go changes", func(t *testing.T) {
		repo, stub, logPath := checkRepo(t)
		_, log := runCheck(t, repo, stub, logPath, "TestHello")
		if !strings.Contains(log, "test GO_PKGS=./cmd/... ./internal/... ./web GO_TEST_ARGS='-run=TestHello'") {
			t.Errorf("focus without Go changes did not search all packages:\n%s", log)
		}
	})
	t.Run("e2e spec", func(t *testing.T) {
		repo, stub, logPath := checkRepo(t)
		out, log := runCheck(t, repo, stub, logPath, "web/e2e/a.spec.ts")
		for _, want := range []string{"build smokeserve", "playwright PLAYWRIGHT_ARGS=e2e/a.spec.ts"} {
			if !strings.Contains(log, want) {
				t.Errorf("log lacks %q:\n%s", want, log)
			}
		}
		for _, unwanted := range []string{"go-format-check", "web-test", "gate"} {
			if strings.Contains(log, unwanted) {
				t.Errorf("focus ran %q:\n%s", unwanted, log)
			}
		}
		if !strings.Contains(out, "e2e/a.spec.ts") {
			t.Errorf("output does not name the spec:\n%s", out)
		}
	})
	t.Run("vitest file", func(t *testing.T) {
		repo, stub, logPath := checkRepo(t)
		_, log := runCheck(t, repo, stub, logPath, "web/src/App.test.tsx")
		if !strings.Contains(log, "web-test WEB_TEST_ARGS=src/App.test.tsx") {
			t.Errorf("vitest focus not passed to web-test:\n%s", log)
		}
		if strings.Contains(log, "test GO_PKGS") || strings.Contains(log, "go-format-check") {
			t.Errorf("vitest focus ran go steps:\n%s", log)
		}
	})
}

func TestCheckGoChangeReachesTransitiveTestImportDependents(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	changeFile(t, repo, "internal/lib/lib.go", "package lib\n\nfunc Hello() {}\n\nfunc Extra() {}\n")
	out, log := runCheck(t, repo, stub, logPath)
	if !strings.Contains(log, "test GO_PKGS=./cmd/app ./internal/app ./internal/audit ./internal/lib\n") {
		t.Errorf("package whose test imports a dependent of the changed package was skipped:\n%s", log)
	}
	if !strings.Contains(out, "./internal/audit") {
		t.Errorf("output does not name the test-import dependent:\n%s", out)
	}
}

func TestCheckFocusQuotesGoRunPatterns(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, pattern, want string
	}{
		{"alternation", "TestA|TestB", "-run=TestA|TestB"},
		{"anchors", "^TestA$", "-run=^TestA$"},
		{"space", "TestA TestB", "-run=TestA TestB"},
		{"single quote", "TestA'B", "-run=TestA'B"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo, stub, logPath := checkRepo(t)
			_, log := runCheck(t, repo, stub, logPath, tc.pattern)
			if !strings.Contains(log, "GO_TEST_ARGS="+shQuote(tc.want)) {
				t.Errorf("focus pattern %q not single-quoted for make:\n%s", tc.pattern, log)
			}
		})
	}
}

func shQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}

func TestMakeCheckPassesFocusRaw(t *testing.T) {
	t.Parallel()
	makefile, err := filepath.Abs(filepath.Join("..", "..", "Makefile"))
	if err != nil {
		t.Fatal(err)
	}
	for _, pattern := range []string{"^TestFoo$/^Sub$", "TestA'B", "TestA|TestB", "TestA TestB"} {
		t.Run(pattern, func(t *testing.T) {
			dir, logPath := t.TempDir(), filepath.Join(t.TempDir(), "args")
			stub := "#!/usr/bin/env bash\nprintf '%s\\n' \"$@\" >> \"$FOCUS_LOG\"\n"
			path := filepath.Join(dir, "scripts", "check.sh")
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(stub), 0o755); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command("make", "-s", "-C", dir, "-f", makefile, "check", "FOCUS="+pattern)
			cmd.Env = append(os.Environ(), "FOCUS_LOG="+logPath)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("make check FOCUS=%q: %v\n%s", pattern, err, out)
			}
			got, err := os.ReadFile(logPath)
			if err != nil {
				t.Fatal(err)
			}
			if want := pattern + "\n"; string(got) != want {
				t.Errorf("make check FOCUS=%q passed %q, want %q", pattern, got, want)
			}
		})
	}
}

func TestCheckWithNoChangesRunsNothing(t *testing.T) {
	t.Parallel()
	repo, stub, logPath := checkRepo(t)
	out, log := runCheck(t, repo, stub, logPath)
	if strings.TrimSpace(log) != "" {
		t.Errorf("make ran with no changes:\n%s", log)
	}
	if !strings.Contains(out, "nothing") {
		t.Errorf("output does not say nothing changed:\n%s", out)
	}
}

func TestAGENTSNamesMakeCheckAsALocalSpeedUp(t *testing.T) {
	t.Parallel()
	agents := repoFile(t, "AGENTS.md")
	gate := agents[strings.Index(agents, "## Gate"):]
	if !strings.Contains(gate, "`make check`") {
		t.Error("AGENTS.md Gate does not name make check")
	}
	if !strings.Contains(gate, "local speed-up") {
		t.Error("AGENTS.md Gate does not call make check a local speed-up")
	}
	if !strings.Contains(gate, "`make gate` stays required before a commit") {
		t.Error("AGENTS.md Gate does not keep make gate required before a commit")
	}
}
