#!/usr/bin/env bash
# Run on the operator host after the native CI dispatcher has queued main.
set -Eeuo pipefail
umask 077

mode=${1:---check}
[[ "$mode" == --check || "$mode" == --publish ]]
repo=https://github.com/HiAi-gg/docsmint.git
state=${DOCSMINT_CI_STATE:-${XDG_STATE_HOME:-$HOME/.local/state}/docsmint-ci}
credentials=${XDG_CONFIG_HOME:-$HOME/.config}/docsmint-release
[[ -s "$state/oss" ]] || exit 0
read -r sha job extra < "$state/oss"
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$job" =~ ^oss-$sha-[0-9]{8}T[0-9]{6}Z$ && -z "$extra" ]]
exec 9>"$state/oss-publish.lock"
flock -n 9 || exit 0

refs=$(git ls-remote --exit-code "$repo" refs/heads/main 'refs/tags/v*')
main=$(awk '$2 == "refs/heads/main" {print $1}' <<< "$refs")
[[ "$main" == "$sha" ]] || exit 0
mapfile -t tags < <(awk -v sha="$sha" '
  $1 == sha && $2 ~ /^refs\/tags\/v[0-9]+\.[0-9]+\.[0-9]+\^\{\}$/ {
    sub(/^refs\/tags\//, "", $2)
    sub(/\^\{\}$/, "", $2)
    print $2
  }
' <<< "$refs")
if (( ${#tags[@]} == 0 )); then
  [[ "$mode" != --check ]] || printf 'No annotated OSS release tag at the current main SHA\n'
  exit 0
fi
if (( ${#tags[@]} != 1 )); then
  printf 'Expected a single annotated OSS release tag at %s\n' "$sha" >&2
  exit 65
fi
tag=${tags[0]}
version=${tag#v}

: "${BUILD01_KNOWN_HOSTS:?Set BUILD-01 pinned SSH host keys}"
: "${BUILD01_SSH_TARGET:?Set BUILD-01 SSH target}"
build=(ssh -n -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15
  -o "UserKnownHostsFile=$BUILD01_KNOWN_HOSTS" "$BUILD01_SSH_TARGET")
receipt=$("${build[@]}" "if test -s '/var/lib/docsmint-ci/jobs/$job/receipts/result.tsv'; then cat '/var/lib/docsmint-ci/jobs/$job/receipts/result.tsv'; fi")
[[ -n "$receipt" ]] || exit 0
IFS=$'\t' read -r tested_sha host started finished result extra <<< "$receipt"
[[ "$tested_sha" == "$sha" && "$host" == vmi3807124 && -n "$started" && -n "$finished" && "$result" == 0 && -z "$extra" ]]

if [[ "$mode" == --publish ]]; then
  npm_code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' \
    "https://registry.npmjs.org/@hiai-gg%2fdocsmint/$version")
  registry_code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' \
    "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.HiAi-gg%2Fdocsmint/versions/$version")
  [[ "$npm_code" == 200 || "$npm_code" == 404 ]]
  [[ "$registry_code" == 200 || "$registry_code" == 404 ]]
  if [[ "$npm_code" == 200 && "$registry_code" == 200 ]]; then
    exit 0
  fi
  if [[ "$npm_code" == 200 ]]; then
    mode=--resume
  else
    latest=$(curl -fsS --max-time 20 https://registry.npmjs.org/@hiai-gg%2fdocsmint/latest | jq -er .version)
    [[ "$latest" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
    if [[ "$latest" == "$version" || "$(printf '%s\n' "$latest" "$version" | sort -V | tail -n 1)" != "$version" ]]; then
      printf 'Refusing to replace npm latest %s with %s\n' "$latest" "$version" >&2
      exit 65
    fi
    export DOCSMINT_NPM_TOKEN_FILE=${DOCSMINT_NPM_TOKEN_FILE:-$credentials/npm-direct-publish-token}
    [[ -s "$DOCSMINT_NPM_TOKEN_FILE" ]]
  fi
  export DOCSMINT_MCP_GITHUB_TOKEN_FILE=${DOCSMINT_MCP_GITHUB_TOKEN_FILE:-$credentials/mcp-registry-github-pat}
  [[ -s "$DOCSMINT_MCP_GITHUB_TOKEN_FILE" ]]
fi

checkout=$(mktemp -d)
trap 'rm -rf -- "$checkout"' EXIT
git -C "$checkout" init -q
git -C "$checkout" remote add origin "$repo"
git -C "$checkout" fetch --quiet --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
[[ "$(git -C "$checkout" cat-file -t "refs/tags/$tag")" == tag ]]
[[ "$(git -C "$checkout" rev-parse "$tag^{commit}")" == "$sha" ]]
git -C "$checkout" checkout --quiet --detach "$sha"
cd "$checkout"
bash scripts/publish-native.sh "$sha" "$job" "$mode" </dev/null
