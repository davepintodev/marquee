# marquee

One small Go service with one React screen: it searches AIOStreams for releases, downloads the chosen file over HTTP into a media library and keeps retrying until a title is complete.

## Conventions

- Go + SQLite (the pure-Go `modernc.org/sqlite` driver, so the container needs no cgo; schema changes are appended to the embedded migration list in `internal/catalog`, never edited), React + Vite in `web/`, built and embedded in the binary: one process, one port, one container.
- Idle memory stays under 80 MB RSS. Downloaded bytes go to disk, never into memory.
- Configuration layers, highest first: `MARQUEE_*` environment variable (locks the setting), value saved through `PATCH /api/settings` (SQLite `settings` table), the JSON file (`MARQUEE_CONFIG`), default. `config.Defs` lists every setting; saved ones apply live through `settings.Manager`, whose `OnChange` hook (`internal/app/live.go`) hands them to the clients, pipeline, scheduler and API. Work already running keeps the values it started with. Missing essentials stop startup with a message naming the setting. Secrets use `config.Secret` and are redacted in logs, errors and dumps; never format a revealed secret.
- The temp path must be on the library's filesystem so the final move is an atomic rename.
- Tests drive the real service in-process over HTTP with fakes for the outside world; no real network in tests. `internal/tmdbfake` is the TMDB fake (counts requests; can fail, rate-limit or hang), `app.Options` injects its URLs, the clock and the rate-limit sleeper, and `internal/apitest` checks real responses against the contract. Pure ports (naming, parsers) get table tests.
- Comments only for a non-obvious why. No hostnames, domains, IPs, usernames or home paths anywhere; use placeholders.
- Commits: `<type>(<scope>): <summary>`, imperative, lowercase, with the why in the body.
- A page that guards unsaved edits must cover every way out of it: Esc, Close, browser Back, a typed hash and reload.

## API contract and fake

`api/openapi.yaml` is the one description of the HTTP API; change it first, then run `make api`. `marquee --fake` (or `MARQUEE_FAKE=1`) serves the whole contract from the fixtures in `internal/fake/fixtures/`, with no essential settings needed, so the UI can be built against it. In real mode (no `--fake`) the routes of tickets not built yet answer 501 in the contract's error shape. A new operation needs a fake route and a case in `internal/fake/contract_test.go`, or the test fails.

## Fresh checkout

Needs Go (see `go.mod`), Node 24 with npm, and `golangci-lint` v2.15+ on `PATH`. `make gate` runs `npm ci` in `web/` by itself the first time; run `cd web && npm ci` to set up the web side without the gate.

## Previews

Every look preview, from any session, runs in the TMDB sandbox: `make preview PORT=<port>`. It builds the one binary and serves the real service with real TMDB (posters, backdrops, overviews, cast, Explore shelves), a fresh database seeded with about 10 random real titles, an empty scratch library, fake AIOStreams and Jellyfin (`cmd/smokeserve --fakes-only`), no TorBox or subfit, and dry run locked on. It touches nothing real: nothing downloads, and every file it writes lives in one scratch folder that is removed when the process group ends.

- Needs a TMDB key in `MARQUEE_TMDB_KEY` or in `${XDG_CONFIG_HOME:-$HOME/.config}/marquee-preview/tmdb-key` (never in the repo); without one it stops and names both. Pick a free port: the live service is not yours to take.
- Start it with `setsid nohup make preview PORT=<port> >"$log" 2>&1 &`, with `$log` a file in your own scratch folder (never the checkout), so it outlives the shell and is its own process group, and check Health shows dry run on. The log gets `preview process group: <id>` and `preview: seeded <n> titles` (a failed add or a service that never answered is named there too, so an empty preview says why): read the id with `grep 'process group' "$log"`. Stop it with `kill -- -<id>` using that number, not `$!`: the fakes stop with it and the scratch folder goes.
- Serve over Tailscale with plain HTTP: the person looking opens `http://<machine-tailscale-name-or-ip>:<port>` from a device on the tailnet. The preview binds all interfaces (`:<port>`, no host before the colon), no TLS, no `tailscale serve --https`, no public tunnel or funnel. Hand over that address and the tab, never `localhost`.
- `marquee --fake` (or `MARQUEE_FAKE=1`) is only for work that needs no art: it draws gradient posters and fixture text, so it cannot show how a page looks (`MARQUEE_FAKE_TORBOX=1` adds the TorBox Health check and uncached releases; `MARQUEE_FAKE_ART_DIR` points at `poster-<titleId>.jpg` and `backdrop-<titleId>.jpg` files that `MARQUEE_TMDB_KEY=<your-tmdb-key> make fake-art ART_DIR=<art-dir>` downloads; the art is TMDB's, so keep the folder outside the repo and never commit it).
- Real mode with real settings is for a ticket that needs them; those settings never go in a command line you print, a log or a PR.
- `make smoke` also runs `web/e2e/real.spec.ts` against the real service with its outside world faked (`cmd/smokeserve`: TMDB, AIOStreams, the debrid file server, TorBox, Jellyfin and subfit in one dev-only process, with a `tv-safe` profile in a generated config file); `bin/smokeserve --fakes-only --dir <dir>` instead seeds a small library and prints the settings that point the real binary at the fakes, for the idle-memory measurement.
- Check the preview yourself before handing it over: drive each acceptance flow in the real page (clicks, toasts, state changes, Esc and close, laptop and phone width) with the preview tools. `make smoke` (not part of the gate) takes the Playwright screenshots and recordings.
- A PR that changes grid layout, copy or fixtures runs `make smoke` and says so in the PR brief.
- The hand-off says in one line what passed and asks the person only for what needs taste (spacing, colour, wording, feel) or what you could not check. Never give them a checklist of steps you can run.
- Stop the server when the look is signed off.

## Gate

`make gate` is the one check before a commit and the CI job named `gate`. It runs, in order:

1. `go vet`
2. format check: `gofmt -l` for Go and `prettier --check` for `web/` (`make format` rewrites both; fails and lists the offending files)
3. `golangci-lint run`
4. `go test` (includes the contract test: `api/openapi.yaml` must validate and every operation must match the fake)
5. web API types check: `web/src/api/schema.d.ts` is generated from the contract and committed; the gate regenerates it and fails when it differs (`make api` rewrites it)
6. web typecheck (`tsc --noEmit`)
7. web lint (`eslint`)
8. web tests (`vitest`)
9. build: Vite build into `web/dist`, then `go build -o bin/marquee ./cmd/marquee`

CI also runs a `gitleaks` job.
