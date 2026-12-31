# marquee

One small Go service with one React screen: it searches AIOStreams for releases, downloads the chosen file over HTTP into a media library and keeps retrying until a title is complete.

## Conventions

- Go + SQLite (the pure-Go `modernc.org/sqlite` driver, so the container needs no cgo; schema changes are appended to the embedded migration list in `internal/catalog`, never edited), React + Vite in `web/`, built and embedded in the binary: one process, one port, one container.
- Idle memory stays under 80 MB RSS. Downloaded bytes go to disk, never into memory.
- Configuration layers, highest first: `MARQUEE_*` environment variable (locks the setting), value saved through `PATCH /api/settings` (SQLite `settings` table), the JSON file (`MARQUEE_CONFIG`), default. `config.Defs` lists every setting; saved ones apply live through `settings.Manager`, whose `OnChange` hook (`internal/app/live.go`) hands them to the clients, pipeline, scheduler and API. Work already running keeps the values it started with. Missing essentials stop startup with a message naming the setting. Secrets use `config.Secret` and are redacted in logs, errors and dumps; never format a revealed secret.
- `release.json` tells the tool that puts merges live where the migrations are listed and which reads show that the app works. A change that moves the list, the database file or one of those routes updates it in the same PR; that PR then waits for the owner to release it.
- The temp path must be on the library's filesystem so the final move is an atomic rename.
- Tests drive the real service in-process over HTTP with fakes for the outside world; no real network in tests. `internal/tmdbfake` is the TMDB fake (counts requests; can fail, rate-limit or hang), `app.Options` injects its URLs, the clock and the rate-limit sleeper, and `internal/apitest` checks real responses against the contract. Pure ports (naming, parsers) get table tests.
- Web tests go where the behaviour needs: Vitest component tests with Testing Library on jsdom (`web/src/*.test.tsx`, driving the real `App` over a stubbed `fetch` and `EventSource`, as `testkit.tsx` does) cover how a screen or component renders a state: badges, copy, toasts, empty and error states, and the API answers behind them. Playwright in `web/e2e/` with `@playwright/test` against the built binary keeps only the cases that need a real browser: layout and CSS, scrolling, focus and keyboard order, navigation and history, images, network and live streams, plus the `smoke.spec.ts` walk. Specs import `test` from `web/e2e/fixtures.ts`, which fails a test on any `console.error`, uncaught page error or HTTP response >= 400 it did not `errors.allow` first, and answers every request off the machine with an empty page. `smoke.spec.ts` walks every route, tab, menu and dialog at `desktop` (1280x800) and `mobile` (390x844), in the one dark theme: nothing scrolls sideways, no image is broken, Esc closes each layer; a new screen, menu or dialog gets a step there. Vitest also keeps pure logic and edges a browser cannot reach reliably (timing, live-stream reconnects, races); a refused or failed answer that exercises the browser's network path stays in the browser with `page.route` (`refuse` in the fixtures).
- Comments only for a non-obvious why. No hostnames, domains, IPs, usernames or home paths anywhere; use placeholders.
- Commits: `<type>(<scope>): <summary>`, imperative, lowercase, with the why in the body.
- A rewritten test keeps every old assertion, or the commit says why it went.
- A page that guards unsaved edits must cover every way out of it: Esc, Close, browser Back, a typed hash and reload.

## API contract and fake

`api/openapi.yaml` is the one description of the HTTP API; change it first, then run `make api`. `marquee --fake` (or `MARQUEE_FAKE=1`) serves the whole contract from the fixtures in `internal/fake/fixtures/`, with no essential settings needed, so the UI can be built against it. In real mode (no `--fake`) the routes of tickets not built yet answer 501 in the contract's error shape. A new operation needs a fake route and a case in `internal/fake/contract_test.go`, or the test fails.

## Fresh checkout

Needs Go (see `go.mod`), Node 24 with pnpm, `golangci-lint` v2.15+ on `PATH`, and Playwright's Chromium (`cd web && pnpm exec playwright install chromium`). `make gate` runs `pnpm install --frozen-lockfile` in `web/` by itself the first time (from `web/pnpm-lock.yaml`); run `cd web && pnpm install --frozen-lockfile` to set up the web side without the gate.

## Previews

The general preview rules (plain HTTP over the tailnet, a detached process group, checking the page yourself, the one-line hand-off, stopping it on sign-off) are in the global rules; this section keeps only what is specific to marquee.

- Every look preview runs in the TMDB sandbox: `make preview PORT=<port>`. It builds the one binary and serves the real service with real TMDB (posters, backdrops, overviews, cast, Explore shelves), a fresh database seeded with about 10 random real titles, an empty scratch library, fake AIOStreams and Jellyfin (`cmd/smokeserve --fakes-only`), no TorBox or subfit, and dry run locked on. It touches nothing real: nothing downloads, and every file it writes lives in one scratch folder that is removed when the process group ends.
- `make preview PORT=<port> DOWNLOADS=1` turns dry run off for paced transfers from the local debrid fake into the scratch library. Both modes load the rescan interval from a scratch config file.
- The TMDB key comes from `MARQUEE_TMDB_KEY` or `${XDG_CONFIG_HOME:-$HOME/.config}/marquee-preview/tmdb-key` (never the repo); without one it stops and names both.
- Ports: use a free one in 8091-8098. 8080 is the live service and 8096 is Jellyfin; neither is yours to take.
- `make preview` makes its own process group: start it with `setsid nohup make preview PORT=<port> >"$log" 2>&1 &` (`$log` in your scratch folder, never the checkout) and check Health shows dry run on. The log gets `preview process group: <id>` and `preview: seeded <n> titles` (a failed add or a service that never answered is named there too); stop it with `kill -- -<id>` using that number, not `$!`, so the fakes and the scratch folder go with it.
- `marquee --fake` (or `MARQUEE_FAKE=1`) is only for work that needs no art: it draws gradient posters and fixture text, so it cannot show how a page looks. `MARQUEE_FAKE_TORBOX=1` adds the TorBox Health check and uncached releases; `MARQUEE_FAKE_ART_DIR` points at `poster-<titleId>.jpg` and `backdrop-<titleId>.jpg` files that `MARQUEE_TMDB_KEY=<your-tmdb-key> make fake-art ART_DIR=<art-dir>` downloads (the art is TMDB's: keep the folder outside the repo, never commit it).
- Real mode with real settings is only for a ticket that needs them; those settings never go in a printed command line, a log or a PR.
- `make e2e` (the gate's last step) runs the Playwright suite: most specs against `marquee --fake`, the lock screen against a second fake with an API token, and `web/e2e/real.spec.ts` against the real service with its outside world faked (`cmd/smokeserve`: TMDB, AIOStreams, the debrid file server, TorBox, Jellyfin and subfit in one dev-only process, with a `tv-safe` profile in a generated config file). Workers run in parallel (4 by default, `MARQUEE_E2E_WORKERS` overrides); each starts its own servers on free ports in its own temp folder (`web/e2e/servers.ts`), so a spec picks one with `test.use({ server: "locked" })`, never a fixed address. `make smoke` is the same run with every test recorded, for the Playwright screenshots and recordings. `bin/smokeserve --fakes-only --dir <dir>` instead seeds a small library and prints the settings that point the real binary at the fakes, for the idle-memory measurement.
- A PR that changes grid layout, copy or fixtures runs `make smoke` and says so in the PR brief.

## Gate

`make gate` is the one check before a commit and the CI job named `gate`. `make check` is a local speed-up while editing: it runs only the gate steps the changed files can affect (Go packages and their dependents, the web track, the contract test and web API types check for `api/openapi.yaml`, and changed e2e specs), and falls back to `make gate` when it cannot tell (go.mod, lockfiles, the Makefile, CI, configuration, fixtures, embedded assets or an unknown path). `make check FOCUS=<pattern>` runs one Go test, vitest file or e2e spec. `make gate` stays required before a commit. Each check runs once. It runs in three phases.

First the Go and web checks side by side, at most `GATE_JOBS` at once (4 by default, set in the `Makefile`; `make gate GATE_JOBS=1` runs them one by one). Each step's output is kept whole, every failing step is named in a `make[1]: ***` line, and the gate stops before the build if any failed:

1. format check: `gofmt -l` for Go and `biome format` for `web/` (`make format` rewrites both; fails and lists the offending files)
2. `golangci-lint run`, which is also the gate's `go vet`: its `govet` linter has every analyzer `go vet` runs pinned in `.golangci.yml`, and `make lint` first runs `scripts/check-govet-parity.sh`, which fails when `go tool vet help` lists an analyzer missing from that pin (`make vet` still runs `go vet` alone)
3. `go test` (includes the contract test: `api/openapi.yaml` must validate and every operation must match the fake)
4. web API types check: `web/src/api/schema.d.ts` is generated from the contract and committed; the gate regenerates it and fails when it differs (`make api` rewrites it)
5. web typecheck (`tsc --noEmit`), the gate's only `tsc` run
6. web lint (`biome lint`)
7. web tests (`vitest`)

Then the build, after every check passed (Vite empties `web/dist`, which the Go packages embed):

8. build: Vite build into `web/dist` (no `tsc`; `pnpm run build`, which the Dockerfile uses, still runs both), then `go build` of `bin/marquee` and `bin/smokeserve` side by side

Then E2E:

9. E2E (`make e2e` outside the gate): Playwright in `web/e2e/`, `smoke.spec.ts` included, against the built binaries; retries 0 locally (fix a flake, never hide it), 1 in CI with a trace kept

CI also runs a `gitleaks` job.
