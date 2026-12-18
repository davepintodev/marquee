package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestWebDependenciesUsePNPM(t *testing.T) {
	t.Parallel()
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
	if err := json.Unmarshal([]byte(repoFile(t, "web/package.json")), &pkg); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(pkg.PackageManager, "pnpm@") {
		t.Errorf("packageManager = %q, want pnpm@<version>", pkg.PackageManager)
	}
	if len(pkg.Overrides) != 0 {
		t.Errorf("package.json still has npm overrides: %v", pkg.Overrides)
	}

	workspace := repoFile(t, "web/pnpm-workspace.yaml")
	if !strings.Contains(workspace, "overrides:") || !strings.Contains(workspace, "openapi-typescript>typescript") {
		t.Errorf("pnpm-workspace.yaml does not carry the openapi-typescript override:\n%s", workspace)
	}

	makefile := repoFile(t, "Makefile")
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

	ci := repoFile(t, ".github/workflows/ci.yml")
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

	dockerfile := repoFile(t, "Dockerfile")
	if !strings.Contains(dockerfile, "pnpm-lock.yaml") || !strings.Contains(dockerfile, "pnpm install --frozen-lockfile") {
		t.Error("Dockerfile does not install from pnpm-lock.yaml with --frozen-lockfile")
	}

	agents := repoFile(t, "AGENTS.md")
	fresh := agents[strings.Index(agents, "## Fresh checkout"):]
	if !strings.Contains(fresh, "pnpm install --frozen-lockfile") || !strings.Contains(fresh, "pnpm exec playwright install chromium") {
		t.Error("AGENTS.md Fresh checkout does not name pnpm")
	}
	if !strings.Contains(agents, "`pnpm run build`, which the Dockerfile uses") {
		t.Error("AGENTS.md Gate does not name pnpm run build")
	}
}

func TestWebTypecheckUsesTypeScript7(t *testing.T) {
	t.Parallel()
	var pkg struct {
		DevDependencies map[string]string `json:"devDependencies"`
		Scripts         map[string]string `json:"scripts"`
	}
	if err := json.Unmarshal([]byte(repoFile(t, "web/package.json")), &pkg); err != nil {
		t.Fatal(err)
	}
	if got := pkg.DevDependencies["typescript"]; !regexp.MustCompile(`^~?7\.\d+\.\d+$`).MatchString(got) {
		t.Errorf("typescript devDependency = %q, want 7.x", got)
	}
	for name, want := range map[string]string{
		"typecheck": "tsc --noEmit",
		"build":     "tsc --noEmit && vite build",
	} {
		if got := pkg.Scripts[name]; got != want {
			t.Errorf("%s script = %q, want %q", name, got, want)
		}
	}
	lock := repoFile(t, "web/pnpm-lock.yaml")
	if !regexp.MustCompile(`(?m)^  typescript@7\.\d+\.\d+:`).MatchString(lock) {
		t.Error("pnpm-lock.yaml does not resolve typescript 7.x")
	}
	if got := regexp.MustCompile(`(?m)^      typescript: 6\.\d+\.\d+$`).FindAllString(lock, -1); len(got) != 1 {
		t.Errorf("pnpm-lock.yaml links TypeScript 6 into %d dependency edges, want only openapi-typescript", len(got))
	}
	workspace := repoFile(t, "web/pnpm-workspace.yaml")
	for _, want := range []string{
		`"openapi-typescript>typescript:peer": "-"`,
		"packageExtensions:\n  openapi-typescript:\n    dependencies:\n      typescript: ~6.0.0",
	} {
		if !strings.Contains(workspace, want) {
			t.Errorf("pnpm-workspace.yaml lacks %q:\n%s", want, workspace)
		}
	}
}
