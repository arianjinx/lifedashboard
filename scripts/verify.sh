#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'echo "verify: RED. The failing check is printed above. Fix the code, never the check." >&2' ERR
export PATH="$HOME/.blood/bin:$PATH" ALCHEMY_TELEMETRY_DISABLED=1

for script in .agents/setup .githooks/* scripts/*.sh scripts/where; do bash -n "$script"; done
[ "$(cat CLAUDE.md)" = @AGENTS.md ] || { echo 'verify: CLAUDE.md holds only the line @AGENTS.md' >&2; exit 1; }
docs=$(git ls-files --cached --others --exclude-standard -- '*.md' | grep -vxE '(AGENTS|CLAUDE|README|DEVICE_CHECKS|DESIGN)\.md|docs/DEVIATIONS\.md' || true)
[ -z "$docs" ] || { echo "verify: put this in README.md or docs/DEVIATIONS.md: $docs" >&2; exit 1; }

for hex in $(sed -n '/^colors:/,/^typography:/s/.*"#\([0-9a-f]\{6\}\)".*/\1/p' DESIGN.md); do
  grep -q "0x${hex}u32" packages/screen/view.blood || { echo "verify: DESIGN.md has #$hex, which packages/screen/view.blood does not; change both together" >&2; exit 1; }
done

bun install --frozen-lockfile --offline || { echo 'verify: the offline install failed; run bash .agents/setup once online' >&2; exit 1; }
bun run lint
bun run typecheck
blood check
blood lint packages/life packages/screen apps/app/web apps/app/mac
bun run test
bun run build

# Only a Mac links the Mac app, so only a Mac builds it and checks how it is signed. `blood check` above types it
# everywhere.
if [ "$(uname)" = Darwin ]; then
  scripts/mac.sh
  signature=$(codesign -dvv 'target/mac/Life Dashboard.app' 2>&1)
  grep -qE '^CodeDirectory .*flags=0x[0-9a-f]+\([a-z,-]*runtime' <<<"$signature" || { echo 'verify: the Mac app is signed without the hardened runtime' >&2; exit 1; }
  # The notes are a view of the system, which only a Mac can draw.
  clang -fobjc-arc -Wall -Wextra -Werror -Wno-unused-parameter apps/app/mac/check/notes.m apps/app/mac/desktop.m \
    -framework AppKit -framework CoreText -o target/mac/check-notes
  target/mac/check-notes "$PWD/packages/screen/fonts/text.ttf"
fi

# Ship: the gate builds everything that ships. A folder below the root with its own package manifest is named on a
# line of scripts/ or the root package.json that is not a comment, so no package island sits outside the gate.
# Swift and Kotlin code is built here. A machine without the toolchain, such as a Linux orb, skips that build only
# while no unpushed commit or uncommitted change touches the code; otherwise the gate fails, so unbuilt native code
# never lands. Each grep -q reads a here-string, not a pipe: under pipefail a pipe it closes early fails the match.
ship_failed=0
ship() { echo "verify: $1" >&2; ship_failed=1; }
gate_text=$(cat scripts/* package.json 2>/dev/null | grep -vE '^[[:space:]]*#|^native ' || true)
for manifest in $(git ls-files -- ':(glob)*/**/package.json' ':(glob)*/**/Cargo.toml' ':(glob)*/**/go.mod' \
  ':(glob)*/**/pyproject.toml' ':(glob)*/**/Package.swift' ':(glob)*/**/settings.gradle*'); do
  dir=$(dirname "$manifest") named=0
  while [ "$dir" != . ]; do
    if grep -qF -- "$dir" <<<"$gate_text"; then named=1 && break; fi
    dir=$(dirname "$dir")
  done
  [ "$named" = 1 ] || ship "$manifest is a package the gate never names; check $(dirname "$manifest") in scripts/verify.sh"
done
if upstream=$(git rev-parse -q --verify '@{u}' 2>/dev/null); then ahead=("$upstream..HEAD"); else ahead=(HEAD --not --remotes); fi
changed=$(git log --name-only --format= "${ahead[@]}"; git diff --name-only HEAD; git ls-files --others --exclude-standard)
native() { # name, tracked-file pattern, toolchain command, build command the gate must run
  grep -qE "$2" <<<"$(git ls-files)" || return 0
  grep -qE "$4" <<<"$gate_text" || ship "this repo has $1 code but the gate never runs $4"
  if ! command -v "$3" >/dev/null && grep -qE "$2" <<<"$changed"; then
    ship "$1 code changed and this machine has no $3; build it on a Mac or the Mac runner before landing"
  fi
}
native Swift '\.swift$|\.pbxproj$|(^|/)project\.yml$' xcodebuild 'xcodebuild|swift build'
native Kotlin '\.kts?$|(^|/)build\.gradle$' java 'gradlew'
[ "$ship_failed" = 0 ] || exit 1

# Privacy: no tracked file names this computer or its home folder.
privacy=(-e "$HOME/")
if [ "$(uname)" = Darwin ]; then privacy+=(-e "$(scutil --get LocalHostName)"); fi
if git grep -nIF "${privacy[@]}" -- . >&2; then
  echo "verify: a tracked file names this computer or its home folder" >&2
  exit 1
fi

# Agents: no commit missing from the upstream names an agent as author, committer or Co-authored-by trailer.
# An Amp-Thread-ID trailer is fine; it names no one.
agent='(^|[^a-z])(amp|claude|codex|copilot|cursor|devin|agent|bot)([^a-z]|$)|ampcode\.com|anthropic\.com|openai\.com|\[bot\]'
if upstream=$(git rev-parse -q --verify '@{u}' 2>/dev/null); then unpushed=("$upstream..HEAD"); else unpushed=(HEAD --not --remotes); fi
who=$(git log --format='%h %an <%ae> | %cn <%ce> | %(trailers:key=Co-authored-by,valueonly,separator=%x20)' "${unpushed[@]}")
if printf '%s\n' "$who" | grep -iE "$agent" >&2; then
  echo "verify: an unpushed commit names an agent; recommit it under your own name" >&2
  exit 1
fi

# Supply: no download piped into a shell, no download from a moving `latest` URL, a SHA-256 check in each setup file
# that downloads, no checkout that leaves its token on disk, no workflow that reads a secret outside an environment,
# and a trustedDependencies field, since without one Bun runs the install scripts of its own list.
supply_failed=0
supply() { echo "verify: $1" >&2; supply_failed=1; }
setup=(.agents .github scripts ':(glob)**/Dockerfile*' ':(glob)**/*.sh' ':!scripts/verify.sh')
piped='(curl|wget)[^|#]*\|[[:space:]]*(sudo[[:space:]]+)?(ba|z)?sh([[:space:]]|$)'
substituted='(ba|z)?sh[[:space:]]+(-c[[:space:]]+)?["'\'']?(<\(|\$\()[[:space:]]*(curl|wget)'
if git grep --untracked -nIE -e "$piped" -e "$substituted" -- "${setup[@]}" >&2; then supply "a download is piped into a shell; save it, check its SHA-256, then run it"; fi
if git grep --untracked -nIE 'https?://[^[:space:]"'\'']*latest' -- "${setup[@]}" >&2; then supply "a download comes from a moving latest URL; pin the release"; fi
for file in $(git grep --untracked -lIE '(curl[^|#]*(-[A-Za-z]*[oO][[:space:]]|--output)|wget[[:space:]])' -- .agents ':(glob)**/Dockerfile*'); do
  grep -qE 'sha256sum|shasum -a 256' "$file" || supply "$file downloads a file with no SHA-256 check"
done
for wf in $(git ls-files '.github/workflows/*.yml' '.github/workflows/*.yaml'); do
  [ "$(grep -cE 'uses:[[:space:]]*actions/checkout@' "$wf" || true)" -le "$(grep -cE 'persist-credentials:[[:space:]]*false' "$wf" || true)" ] || supply "$wf: add persist-credentials: false to each actions/checkout"
  if grep -oE 'secrets\.[A-Za-z0-9_]+' "$wf" | grep -qvx 'secrets.GITHUB_TOKEN' && ! grep -qE '^[[:space:]]*environment:' "$wf"; then supply "$wf reads a secret outside an environment; put the job in environment: production"; fi
done
if [ -f package.json ] && ! grep -q '"trustedDependencies"' package.json; then supply 'package.json needs "trustedDependencies": [] or the packages it trusts'; fi
[ "$supply_failed" = 0 ] || exit 1

# Advisories: no package in a tracked lockfile has a known advisory in OSV. It runs on every call and never from a
# cache, so a new advisory against an unchanged lockfile still fails. osv-scanner comes from .agents/setup and needs
# api.osv.dev; without either the gate fails and says so. Accept an advisory only in an osv-scanner.toml beside its
# lockfile, with a reason and an ignoreUntil date.
lockfiles=()
while IFS= read -r lockfile; do lockfiles+=(-L "$lockfile"); done < <(git ls-files -- ':(glob)**/bun.lock' ':(glob)**/package-lock.json' \
  ':(glob)**/pnpm-lock.yaml' ':(glob)**/yarn.lock' ':(glob)**/Cargo.lock' ':(glob)**/go.mod' ':(glob)**/uv.lock' \
  ':(glob)**/poetry.lock' ':(glob)**/Package.resolved' ':(glob)**/Gemfile.lock' ':(glob)**/pubspec.lock')
if [ "${#lockfiles[@]}" -gt 0 ]; then
  if ! command -v osv-scanner >/dev/null; then
    echo "verify: install osv-scanner with .agents/setup to check the lockfiles for advisories" >&2
    exit 1
  fi
  osv=0
  osv-scanner scan source "${lockfiles[@]}" >&2 || osv=$?
  case "$osv" in
    0) ;;
    1) echo "verify: a locked package has a known advisory; bump it, or accept it in osv-scanner.toml with a reason" >&2 && exit 1 ;;
    *) echo "verify: osv-scanner exited $osv and checked nothing; it needs api.osv.dev" >&2 && exit 1 ;;
  esac
fi

# Secrets: none in any commit, in the changes not yet committed, or in a file not yet added.
# A secret found in history stays a leak after the line is gone: rotate it,
# then add its fingerprint to .gitleaksignore.
if ! command -v gitleaks >/dev/null; then
  echo "verify: install gitleaks (https://github.com/gitleaks/gitleaks) to scan for secrets" >&2
  exit 1
fi
gitleaks git --no-banner --redact .
git diff HEAD | gitleaks stdin --no-banner --redact
git ls-files -z --others --exclude-standard | xargs -0 -r -n1 gitleaks dir --no-banner --redact --log-level warn

echo "verify: green"
