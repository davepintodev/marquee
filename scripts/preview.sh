#!/usr/bin/env bash
# A look preview that looks and works like production and touches nothing real:
# the real binary with real TMDB (posters, backdrops, overviews, Explore), a
# fresh database seeded with random real titles, an empty scratch library, fake
# AIOStreams and Jellyfin from cmd/smokeserve, no TorBox or subfit, dry run on unless DOWNLOADS=1.
#
#   scripts/preview.sh <port>          (make preview PORT=<port>)
#
# Everything it writes lives in one scratch folder that is removed when the
# process group ends; stop it with `kill -- -<process group id>`.
#
# PREVIEW_BIN_DIR (default bin), PREVIEW_NO_BUILD=1, PREVIEW_HEALTH_TRIES and
# PREVIEW_HEALTH_INTERVAL let the test run the orchestration against stand-in
# binaries without waiting 30 s for a service that never answers.
set -euo pipefail

port=${1:-}
case $port in
'' | *[!0-9]*)
	echo "usage: make preview PORT=<port>" >&2
	exit 2
	;;
esac

key=${MARQUEE_TMDB_KEY:-}
keyfile=${XDG_CONFIG_HOME:-$HOME/.config}/marquee-preview/tmdb-key
if [ -z "$key" ] && [ -r "$keyfile" ]; then
	key=$(tr -d '\n' <"$keyfile")
fi
if [ -z "$key" ]; then
	echo "MARQUEE_TMDB_KEY is not set: export it, or put your TMDB key in \${XDG_CONFIG_HOME:-\$HOME/.config}/marquee-preview/tmdb-key" >&2
	exit 1
fi

# Seeding posts to whatever answers on the port, so a taken port (the live
# service, say) must stop the preview before anything starts.
if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
	echo "port $port is in use: pick a free port" >&2
	exit 1
fi

root=$(cd "$(dirname "$0")/.." && pwd)
bin=${PREVIEW_BIN_DIR:-$root/bin}
if [ -z "${PREVIEW_NO_BUILD:-}" ]; then
	make -s -C "$root" build smokeserve >&2
fi

box=$(mktemp -d "${TMPDIR:-/tmp}/marquee-preview-XXXXXX")
pids=()
cleanup() {
	trap '' EXIT INT TERM HUP
	if [ ${#pids[@]} -gt 0 ]; then
		kill "${pids[@]}" 2>/dev/null || true
		wait "${pids[@]}" 2>/dev/null || true
	fi
	rm -rf "$box"
}
trap cleanup EXIT
trap 'exit 143' INT TERM HUP
echo "preview scratch folder: $box" >&2
echo "preview process group: $(ps -o pgid= $$ | tr -d ' ')" >&2

mkdir -p "$box/home" "$box/data" "$box/lib/movies" "$box/lib/tv" "$box/lib/tmp"
# Files already on disk, adopted at startup, so the title page shows them:
# Pulp Fiction and two Breaking Bad episodes as if imported from a release,
# The Dark Knight and a third episode as found. Sparse files take no space.
pulp="Pulp Fiction (1994)/Pulp Fiction (1994) [Bluray-1080p].mkv"
knight="The Dark Knight (2008)/The Dark Knight (2008) [Bluray-2160p].mkv"
mkdir -p "$box/lib/movies/${pulp%/*}" "$box/lib/movies/${knight%/*}"
truncate -s 2340000000 "$box/lib/movies/$pulp"
truncate -s 61200000000 "$box/lib/movies/$knight"
bad="$box/lib/tv/Breaking Bad/Season 01"
mkdir -p "$bad"
truncate -s 4100000000 "$bad/Breaking Bad - S01E01 - Pilot [Bluray-1080p].mkv"
truncate -s 2900000000 "$bad/Breaking Bad - S01E02 - Cat's in the Bag... [WEBDL-1080p].mkv"
truncate -s 1400000000 "$bad/Breaking Bad - S01E03 - ...And the Bag's in the River [WEBDL-720p].mkv"
fakes=(--fakes-only --dir "$box/fakes")
[ "${DOWNLOADS:-}" = 1 ] && fakes+=(--downloads)
"$bin/smokeserve" "${fakes[@]}" >"$box/fakes.env" 2>"$box/fakes.log" &
pids+=($!)
for _ in $(seq 50); do
	grep -q MARQUEE_JELLYFIN_KEY "$box/fakes.env" 2>/dev/null && break
	sleep 0.2
done
fake() { sed -n "s/^$1=//p" "$box/fakes.env"; }
if [ -z "$(fake MARQUEE_JELLYFIN_KEY)" ]; then
	echo "the fakes did not start; see their log:" >&2
	tail -n 5 "$box/fakes.log" >&2
	exit 1
fi

(
	up=
	for _ in $(seq "${PREVIEW_HEALTH_TRIES:-100}"); do
		curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && up=1 && break
		sleep "${PREVIEW_HEALTH_INTERVAL:-0.3}"
	done
	if [ -z "$up" ]; then
		echo "preview: the service did not answer on :$port, no titles added" >&2
		exit 0
	fi
	pool="movie:27205 movie:603 movie:496243 movie:438631 movie:545611 movie:872585 movie:1233413 movie:569094 series:1396 series:1668 series:1408 series:95396 series:100088 series:66732 series:136315 series:76479"
	if [ "${DOWNLOADS:-}" = 1 ]; then
		pool="movie:603 movie:496243 movie:438631 movie:872585 movie:545611 movie:1233413 movie:569094 movie:329865 movie:949 movie:27205"
	else
		pool=$(printf '%s\n' $pool | shuf -n 10)
	fi
	added=0
	for t in $pool; do
		if curl -sf -o /dev/null -X POST -H 'Content-Type: application/json' \
			-d "{\"kind\":\"${t%%:*}\",\"tmdbId\":${t#*:}}" "http://127.0.0.1:$port/api/titles"; then
			added=$((added + 1))
			if [ "${DOWNLOADS:-}" = 1 ] && [ "$t" = movie:603 ]; then
				for _ in $(seq 60); do
					curl -sf -X POST "http://127.0.0.1:$port/api/titles/movie-603/downloads/pause" | grep -q '"paused"' && break
					sleep 1
				done
			fi
		else
			echo "preview: adding ${t%%:*} ${t#*:} failed (is the TMDB key valid?)" >&2
		fi
	done
	echo "preview: seeded $added titles" >&2
	adopted() {
		for _ in $(seq "${PREVIEW_HEALTH_TRIES:-100}"); do
			curl -sf "http://127.0.0.1:$port/api/titles/$1" | grep -q '"file"' && return
			sleep "${PREVIEW_HEALTH_INTERVAL:-0.3}"
		done
	}
	record() { "$bin/smokeserve" --data "$box/data" --record-import "$@"; }
	adopted movie-680
	if record movie-680 --library "$box/lib/movies" --pick \
		--release Pulp.Fiction.1994.1080p.BluRay.DTS-HD.MA.5.1.x264-FGT --resolution 1080p --quality BluRay; then
		echo "preview: Pulp Fiction is on disk from a release, The Dark Knight adopted" >&2
	else
		echo "preview: could not record Pulp Fiction's import" >&2
	fi
	adopted series-1396
	if record series-1396 --library "$box/lib/tv" --episode s01e01 --pick \
		--release Breaking.Bad.S01E01.1080p.BluRay.DD5.1.x264-DEMAND --resolution 1080p --quality BluRay &&
		record series-1396 --library "$box/lib/tv" --episode s01e02 \
			--release Breaking.Bad.S01E02.1080p.WEB-DL.DDP5.1.H.264-NTb --resolution 1080p --quality WEB-DL; then
		echo "preview: Breaking Bad has two episodes from releases, one adopted" >&2
	else
		echo "preview: could not record Breaking Bad's imports" >&2
	fi
) &
pids+=($!)

# A clean environment: nothing of the caller's reaches the service, and a
# home folder inside the scratch folder keeps any stray write in it.
dry_run=true
if [ "${DOWNLOADS:-}" = 1 ]; then dry_run=false; fi
echo '{"rescan_interval":"30m"}' >"$box/config.json"
env -i MARQUEE_CONFIG="$box/config.json" HOME="$box/home" PATH="$PATH" \
	MARQUEE_DRY_RUN="$dry_run" MARQUEE_TMDB_KEY="$key" \
	MARQUEE_AIOSTREAMS_MANIFEST_URL="$(fake MARQUEE_AIOSTREAMS_MANIFEST_URL)" \
	MARQUEE_JELLYFIN_URL="$(fake MARQUEE_JELLYFIN_URL)" MARQUEE_JELLYFIN_KEY="$(fake MARQUEE_JELLYFIN_KEY)" \
	MARQUEE_DATA_DIR="$box/data" MARQUEE_MOVIES_PATH="$box/lib/movies" MARQUEE_SERIES_PATH="$box/lib/tv" \
	MARQUEE_TEMP_PATH="$box/lib/tmp" MARQUEE_LISTEN=":$port" "$bin/marquee" &
pids+=($!)
wait "${pids[-1]}"
