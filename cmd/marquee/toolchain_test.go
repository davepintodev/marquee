package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func readRepoFile(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestWebDependenciesUsePNPM(t *testing.T) {
	if _, err := os.Stat(filepath.Join("..", "..", "web", "pnpm-lock.yaml")); err != nil {
		t.Fatalf("pnpm lockfile: %v", err)
	}
	if _, err := os.Stat(filepath.Join("..", "..", "web", "package-lock.json")); err == nil {
		t.Error("web/package-lock.json still exists")
	}

	var pkg struct {
		PackageManager string         `json:"packageManager"`
		Overrides      map[string]any `json:"overrides"`
	}
	if err := json.Unmarshal([]byte(readRepoFile(t, "web/package.json")), &pkg); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(pkg.PackageManager, "pnpm@") {
		t.Errorf("packageManager = %q, want pnpm@<version>", pkg.PackageManager)
	}
	if len(pkg.Overrides) != 0 {
		t.Errorf("package.json still has npm overrides: %v", pkg.Overrides)
	}

	workspace := readRepoFile(t, "web/pnpm-workspace.yaml")
	if !strings.Contains(workspace, "overrides:") || !strings.Contains(workspace, "openapi-typescript>typescript") {
		t.Errorf("pnpm-workspace.yaml does not carry the openapi-typescript override:\n%s", workspace)
	}

	makefile := readRepoFile(t, "Makefile")
	for _, want := range []string{
		"$(WEB)/node_modules: $(WEB)/pnpm-lock.yaml",
		"pnpm install --frozen-lockfile",
	} {
		if !strings.Contains(makefile, want) {
			t.Errorf("Makefile lacks %q", want)
		}
	}
	if regexp.MustCompile(`\bnpm\b|\bnpx\b`).MatchString(makefile) {
		t.Error("Makefile still mentions npm or npx")
	}

	ci := readRepoFile(t, ".github/workflows/ci.yml")
	for _, want := range []string{
		"cache: pnpm",
		"cache-dependency-path: web/pnpm-lock.yaml",
		"pnpm install --frozen-lockfile",
		"playwright install --with-deps chromium",
	} {
		if !strings.Contains(ci, want) {
			t.Errorf("ci.yml lacks %q", want)
		}
	}
	if strings.Contains(ci, "cache: npm") || strings.Contains(ci, "package-lock.json") {
		t.Error("ci.yml still uses the npm cache")
	}

	dockerfile := readRepoFile(t, "Dockerfile")
	if !strings.Contains(dockerfile, "pnpm-lock.yaml") || !strings.Contains(dockerfile, "pnpm install --frozen-lockfile") {
		t.Error("Dockerfile does not install from pnpm-lock.yaml with --frozen-lockfile")
	}

	agents := readRepoFile(t, "AGENTS.md")
	fresh := agents[strings.Index(agents, "## Fresh checkout"):]
	if !strings.Contains(fresh, "pnpm install --frozen-lockfile") || !strings.Contains(fresh, "pnpm exec playwright install chromium") {
		t.Error("AGENTS.md Fresh checkout does not name pnpm")
	}
	if !strings.Contains(agents, "`pnpm run build`, which the Dockerfile uses") {
		t.Error("AGENTS.md Gate does not name pnpm run build")
	}
}
