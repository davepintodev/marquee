GO_PKGS := ./cmd/... ./internal/... ./web
WEB := web

.PHONY: gate gate-checks e2e smoke smokeserve fake-art preview api vet format format-check go-format-check web-format-check lint test web-api web-api-check web-typecheck web-lint web-test web-build build

# The most gate steps that run at once (make gate GATE_JOBS=1 runs them one
# by one).
GATE_JOBS ?= 4

PLAYWRIGHT = cd $(WEB) && npx playwright test

# The Go and web checks share nothing, so they run together, each step's
# output kept whole and every failing step named (-k). The build waits for
# all of them because Vite empties web/dist, which the Go packages embed.
# E2E runs last, against the binaries the build just made.
gate:
	@$(MAKE) --no-print-directory -k -j$(GATE_JOBS) --output-sync=target gate-checks \
		|| { echo "gate: failed: see the step(s) named in the *** lines above"; exit 1; }
	@$(MAKE) --no-print-directory -j$(GATE_JOBS) --output-sync=target build smokeserve
	$(PLAYWRIGHT)

# go vet runs inside golangci-lint (govet, with go vet's analyzers pinned in
# .golangci.yml), so the gate does not run it twice.
gate-checks: format-check lint test web-api-check web-typecheck web-lint web-test

$(WEB)/node_modules: $(WEB)/package-lock.json
	cd $(WEB) && npm ci
	@touch $@

vet:
	go vet $(GO_PKGS)

# Tracked and untracked-but-not-ignored files that exist, so a new file is
# checked before it is staged and web/node_modules (gitignored) is never
# walked. gofmt -l exits 0 even when it lists files, so the target fails on
# its output, and on gofmt itself failing.
GO_FILES = $$(git ls-files --cached --others --exclude-standard -- '*.go' | while read -r f; do [ -f "$$f" ] && echo "$$f"; done)

go-format-check:
	@out=$$(gofmt -l $(GO_FILES)) || { echo "gofmt failed"; exit 1; }; \
	if [ -n "$$out" ]; then echo "$$out"; echo "not gofmt-formatted: run 'make format' and commit"; exit 1; fi

web-format-check: $(WEB)/node_modules
	cd $(WEB) && npm run format:check

format-check: go-format-check web-format-check

format: $(WEB)/node_modules
	gofmt -w $(GO_FILES)
	cd $(WEB) && npm run format

lint:
	golangci-lint run $(GO_PKGS)

test:
	go test $(GO_PKGS)

api: web-api

web-api: $(WEB)/node_modules
	cd $(WEB) && npm run api

web-api-check: $(WEB)/node_modules
	cd $(WEB) && npx openapi-typescript ../api/openapi.yaml | diff -u src/api/schema.d.ts - \
		|| { echo "web/src/api/schema.d.ts is stale: run 'make api' and commit it"; exit 1; }

web-typecheck: $(WEB)/node_modules
	cd $(WEB) && npm run typecheck

web-lint: $(WEB)/node_modules
	cd $(WEB) && npm run lint

web-test: $(WEB)/node_modules
	cd $(WEB) && npm test

# Vite empties dist/, which removes the placeholder that lets the Go
# embed compile before the first web build. No tsc here: the gate
# typechecks in web-typecheck (npm run build, used by the Dockerfile, still
# does both).
web-build: $(WEB)/node_modules
	cd $(WEB) && npx vite build
	@touch $(WEB)/dist/.gitkeep

build: web-build
	go build -o bin/marquee ./cmd/marquee

# The real service with its outside world faked, serving the built UI: the
# smoke test's second server, and the fakes for the idle-memory measurement.
smokeserve: web-build
	go build -o bin/smokeserve ./cmd/smokeserve

# Needs a Playwright browser (`cd web && npx playwright install chromium`).
e2e: build smokeserve
	$(PLAYWRIGHT)

# The same run with every test recorded; screenshots and recordings go to
# MARQUEE_SHOTS_DIR.
smoke: build smokeserve
	cd $(WEB) && MARQUEE_RECORD=1 npx playwright test

# Not part of the gate: downloads the fixture titles' real posters and
# backdrops into ART_DIR for `marquee --fake`. Needs MARQUEE_TMDB_KEY.
fake-art:
	@test -n "$(ART_DIR)" || { echo "usage: make fake-art ART_DIR=<art-dir>"; exit 2; }
	go run ./cmd/fakeart "$(ART_DIR)"

# Not part of the gate: a look preview that looks and works like production
# and touches nothing real (real TMDB, random real titles, dry run). Needs
# MARQUEE_TMDB_KEY or the key file named in AGENTS.md.
preview:
	@test -n "$(PORT)" || { echo "usage: make preview PORT=<port>"; exit 2; }
	@exec scripts/preview.sh "$(PORT)"
