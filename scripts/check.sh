#!/usr/bin/env bash
# Fast local check: runs only the gate steps the changed files can affect, or
# one test or spec when given a focus (<pattern>) as FOCUS. Falls back to the
# full gate whenever the impact of a change cannot be bounded.
set -euo pipefail

focus=${1:-}
unset MAKEFLAGS MAKELEVEL 2>/dev/null || true

root=$(git rev-parse --show-toplevel 2>/dev/null) || {
	echo "check: not inside a git checkout; running the full gate"
	exec make gate
}
cd "$root"

fallback=""
note_fallback() {
	if [ -z "$fallback" ]; then
		fallback=$1
	fi
}

go_files=()
web_files=()
spec_files=()
api_changed=0

base=""
if ! git rev-parse --verify -q origin/main >/dev/null; then
	note_fallback "origin/main is not available to diff against"
else
	base=$(git merge-base origin/main HEAD 2>/dev/null) || note_fallback "cannot find the merge base with origin/main"
fi

changed=()
if [ -n "$base" ]; then
	if ! changed_list=$(git diff --name-only --no-renames "$base" -- && git ls-files --others --exclude-standard); then
		note_fallback "git could not list the changed files"
	else
		while IFS= read -r f; do
			[ -n "$f" ] && changed+=("$f")
		done < <(printf '%s\n' "$changed_list" | sort -u)
	fi
fi

for f in ${changed[@]+"${changed[@]}"}; do
	case "$f" in
	cmd/*.go | internal/*.go | api/embed.go)
		go_files+=("$f")
		;;
	api/openapi.yaml)
		api_changed=1
		;;
	web/src/*)
		web_files+=("$f")
		;;
	web/e2e/*.spec.ts)
		if [ -f "$f" ]; then
			spec_files+=("$f")
		else
			note_fallback "$f is a removed e2e spec"
		fi
		;;
	go.mod | go.sum)
		note_fallback "$f can change every Go package"
		;;
	web/pnpm-lock.yaml | web/pnpm-workspace.yaml | web/package.json)
		note_fallback "$f can change every web dependency"
		;;
	Makefile | scripts/* | Dockerfile)
		note_fallback "$f changes the check or build configuration"
		;;
	.github/* | .golangci.yml)
		note_fallback "$f changes CI or checker configuration"
		;;
	web/embed.go | web/public/* | web/index.html | web/vite.config.ts | web/tsconfig.json | web/biome.json | web/playwright.config*.ts)
		note_fallback "$f changes embedded assets or web configuration"
		;;
	web/e2e/*)
		note_fallback "$f is shared e2e fixture or helper code"
		;;
	internal/fake/fixtures/* | internal/aiostreamsfake/fixtures/*)
		note_fallback "$f changes shared fixtures"
		;;
	*)
		note_fallback "$f is a path the affected check does not map"
		;;
	esac
done

go_pkgs=()
if [ -z "$fallback" ] && [ ${#go_files[@]} -gt 0 ]; then
	if ! pkg_lines=$(go list -f '{{.ImportPath}}{{"|"}}{{.Dir}}{{"|"}}{{range .Deps}}{{.}} {{end}}{{"|"}}{{range .TestImports}}{{.}} {{end}}{{"|"}}{{range .XTestImports}}{{.}} {{end}}' ./cmd/... ./internal/... ./api/... ./web 2>/dev/null); then
		note_fallback "go list could not resolve the changed Go packages"
	elif [ -z "$pkg_lines" ]; then
		note_fallback "go list found no Go packages"
	else
		declare -A rel_of=() deps_of=() test_imports_of=() rel_to_ip=()
		declare -a all_ips=()
		while IFS='|' read -r ip dir deps timps ximps; do
			[ -n "$ip" ] || continue
			rel=${dir#"$root"/}
			target="./$rel"
			[ "$rel" = "." ] && target="."
			rel_of[$ip]=$target
			rel_to_ip[$rel]=$ip
			deps_of[$ip]=" $deps "
			test_imports_of[$ip]=" $timps $ximps "
			all_ips+=("$ip")
		done <<<"$pkg_lines"

		declare -A changed_non_test=() changed_test=()
		for f in "${go_files[@]}"; do
			dir=${f%/*}
			ip=${rel_to_ip[$dir]:-}
			if [ -z "$ip" ]; then
				note_fallback "$f does not belong to a known Go package"
				break
			fi
			if [[ "$f" == *_test.go ]]; then
				changed_test[$ip]=1
			else
				changed_non_test[$ip]=1
			fi
		done

		if [ -z "$fallback" ]; then
			declare -A non_test_affected=() affected=()
			for ip in "${!changed_non_test[@]}"; do
				non_test_affected[$ip]=1
			done
			if [ ${#non_test_affected[@]} -gt 0 ]; then
				for ip in "${all_ips[@]}"; do
					if [ -n "${non_test_affected[$ip]:-}" ]; then
						continue
					fi
					imps=${deps_of[$ip]}
					for base_ip in "${!non_test_affected[@]}"; do
						case "$imps" in
						*" $base_ip "*)
							non_test_affected[$ip]=1
							break
							;;
						esac
					done
				done
			fi
			for ip in "${!changed_test[@]}" "${!non_test_affected[@]}"; do
				affected[$ip]=1
			done
			if [ ${#non_test_affected[@]} -gt 0 ]; then
				for ip in "${all_ips[@]}"; do
					if [ -n "${affected[$ip]:-}" ]; then
						continue
					fi
					timps=${test_imports_of[$ip]}
					for base_ip in "${!non_test_affected[@]}"; do
						case "$timps" in
						*" $base_ip "*)
							affected[$ip]=1
							break
							;;
						esac
					done
				done
			fi
			while IFS= read -r ip; do
				[ -n "$ip" ] && go_pkgs+=("${rel_of[$ip]}")
			done < <(printf '%s\n' "${!affected[@]}" | sort)
		fi
	fi
fi

sh_quote() {
	local rest=$1 out="'"
	while [[ $rest == *"'"* ]]; do
		out+="${rest%%"'"*}"
		out+="'\\''"
		rest=${rest#*"'"}
	done
	printf '%s' "$out$rest'"
}

run() {
	printf 'check: run make'
	printf ' %q' "$@"
	printf '\n'
	make --no-print-directory "$@"
}

if [ -n "$focus" ]; then
	case "$focus" in
	*.spec.ts | *.spec.ts:*)
		spec=${focus#web/}
		case "$spec" in
		e2e/*) ;;
		*) spec="e2e/$spec" ;;
		esac
		echo "check: focus e2e spec $spec"
		run build smokeserve
		run playwright PLAYWRIGHT_ARGS="$spec"
		exit 0
		;;
	*.test.ts | *.test.tsx)
		file=${focus#web/}
		echo "check: focus vitest file $file"
		run web-test WEB_TEST_ARGS="$file"
		exit 0
		;;
	esac
	pkgs="${go_pkgs[*]:-./cmd/... ./internal/... ./web}"
	echo "check: focus Go test $focus"
	run test GO_PKGS="$pkgs" GO_TEST_ARGS="$(sh_quote "-run=$focus")"
	exit 0
fi

if [ -n "$fallback" ]; then
	echo "check: running the full gate: $fallback"
	exec make gate
fi

if [ ${#changed[@]} -eq 0 ]; then
	echo "check: no changes since origin/main or in the working tree; nothing to run"
	exit 0
fi

echo "check: diff origin/main ($(git rev-parse --short "$base")) + working tree: ${#changed[@]} file(s) changed"
if [ ${#go_files[@]} -gt 0 ]; then
	if [ ${#changed_non_test[@]} -eq 0 ]; then
		echo "check: Go track: ${go_files[*]} -> packages ${go_pkgs[*]} (test-only change, dependents unaffected)"
	else
		echo "check: Go track: ${go_files[*]} -> packages ${go_pkgs[*]} (affected packages and their dependents)"
	fi
fi
if [ ${#web_files[@]} -gt 0 ]; then
	echo "check: web track: ${web_files[*]} -> web format, typecheck, lint, tests, build"
fi
if [ "$api_changed" -eq 1 ]; then
	echo "check: API contract: api/openapi.yaml -> contract test (internal/fake) and web API types check"
fi
if [ ${#spec_files[@]} -gt 0 ]; then
	echo "check: e2e specs: ${spec_files[*]} -> those specs"
fi

if [ ${#go_files[@]} -gt 0 ]; then
	run go-format-check
	run lint GO_PKGS="${go_pkgs[*]}"
	run test GO_PKGS="${go_pkgs[*]}"
fi
if [ ${#web_files[@]} -gt 0 ]; then
	run web-format-check
	run web-typecheck
	run web-lint
	run web-test
fi
if [ "$api_changed" -eq 1 ]; then
	run test GO_PKGS="./internal/fake"
	run web-api-check
fi

built=0
if [ ${#go_files[@]} -gt 0 ] || [ ${#web_files[@]} -gt 0 ]; then
	run build smokeserve
	built=1
fi
if [ ${#spec_files[@]} -gt 0 ]; then
	if [ "$built" -eq 0 ]; then
		run build smokeserve
	fi
	specs=()
	for f in "${spec_files[@]}"; do
		specs+=("${f#web/}")
	done
	run playwright PLAYWRIGHT_ARGS="${specs[*]}"
fi
