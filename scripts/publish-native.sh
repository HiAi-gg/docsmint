#!/usr/bin/env bash
# Run on the operator host. Build artifacts come from the trusted BUILD-01 job.
set -Eeuo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
sha=${1:?Usage: publish-native.sh <main-sha> <BUILD-01-job-id> [--publish|--resume]}
job=${2:?Successful BUILD-01 job required}
mode=${3:---check}
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$job" =~ ^oss-$sha-[0-9]{8}T[0-9]{6}Z$ ]]
[[ "$mode" == --check || "$mode" == --publish || "$mode" == --resume ]]
[[ "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain)" ]]
[[ "$(git ls-remote --exit-code origin refs/heads/main | cut -f1)" == "$sha" ]]
version=$(jq -er .version package.public.json)
bun run scripts/release-version-validator.ts "v$version"
bun run scripts/validate-mcp-catalog.ts

: "${BUILD01_KNOWN_HOSTS:?Set BUILD-01 pinned SSH host keys}"
: "${BUILD01_SSH_TARGET:?Set BUILD-01 SSH target}"
ssh_build=(ssh -n -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15
  -o "UserKnownHostsFile=$BUILD01_KNOWN_HOSTS" "$BUILD01_SSH_TARGET")
receipt_path="/var/lib/docsmint-ci/jobs/$job/receipts"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
for file in result.tsv package.sha512 package.tgz trivy-api.sarif trivy-web.sarif trivy-api-critical.json trivy-web-critical.json; do
  "${ssh_build[@]}" "cat '$receipt_path/$file'" > "$scratch/$file"
done
test "$(wc -l < "$scratch/result.tsv")" -eq 1
IFS=$'\t' read -r checked_sha host started finished status extra < "$scratch/result.tsv"
[[ "$checked_sha" == "$sha" && "$host" == vmi3807124 && -n "$started" && -n "$finished" && "$status" == 0 && -z "$extra" ]]
(cd "$scratch" && sha512sum --check package.sha512)
tar -xOf "$scratch/package.tgz" package/package.json |
  jq -e --arg version "$version" '.name == "@hiai-gg/docsmint" and .version == $version' >/dev/null
for report in "$scratch"/trivy-*.sarif; do
  jq -e '[.runs[].results[] | select(.ruleId | IN("CVE-2026-107494", "CVE-2026-124709", "CVE-2026-140044"))] | length == 0' "$report" >/dev/null
done
for report in "$scratch"/trivy-*-critical.json; do
  jq -e '(.Results | type == "array") and ([.Results[] | .Vulnerabilities[]?] | length == 0)' "$report" >/dev/null
done

registry_version="https://registry.npmjs.org/@hiai-gg%2fdocsmint/$version"
integrity="sha512-$(openssl dgst -sha512 -binary "$scratch/package.tgz" | openssl base64 -A)"
if [[ "$mode" == --check ]]; then
  printf 'Verified release package %s and scan reports for %s\n' "$version" "$sha"
  exit 0
fi
[[ "$(git cat-file -t "refs/tags/v$version")" == tag && "$(git rev-parse "v$version^{commit}")" == "$sha" ]]
: "${DOCSMINT_MCP_GITHUB_TOKEN_FILE:?Use the stored GitHub organization-owner PAT for MCP publishing}"
bun scripts/publish-native-registry.ts preflight

read_registry() {
  local url=$1 out=$2
  curl -sS --max-time 30 -H 'Cache-Control: no-cache' -o "$out" -w '%{http_code}' \
    "$url?docsmint_verify=$(date +%s)" || true
}

wait_for_public_readback() {
  local url=$1 out=$2 deadline=$3 status
  while (( SECONDS < deadline )); do
    status=$(read_registry "$url" "$out")
    case "$status" in
      200) return 0 ;;
      000|404|429|5??) sleep 10 ;;
      *) printf 'Unexpected npm readback status %s\n' "$status" >&2; return 65 ;;
    esac
  done
  printf 'npm readback did not converge. Retry with --resume after the artifact becomes visible.\n' >&2
  return 75
}

publish_npm_package() (
  npm_config=()
  if [[ -n "${DOCSMINT_NPM_TOKEN_FILE:-}" ]]; then
    [[ -f "$DOCSMINT_NPM_TOKEN_FILE" && ! -L "$DOCSMINT_NPM_TOKEN_FILE" ]]
    [[ "$(stat -c '%u %a' -- "$DOCSMINT_NPM_TOKEN_FILE")" == "$(id -u) 600" ]]
    NODE_AUTH_TOKEN="$(< "$DOCSMINT_NPM_TOKEN_FILE")"
    [[ "$NODE_AUTH_TOKEN" =~ ^npm_[A-Za-z0-9_-]{20,256}$ ]]
    export NODE_AUTH_TOKEN
    cd "$scratch"
    printf '%s\n' '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}' > "$scratch/npmrc"
    npm_config=(--userconfig "$scratch/npmrc" --globalconfig /dev/null
      --cache "$scratch/npm-cache" --logs-max 0)
    unset NPM_CONFIG_OTP npm_config_otp
  fi
  npm "${npm_config[@]}" whoami --registry https://registry.npmjs.org >/dev/null
  npm "${npm_config[@]}" publish "$scratch/package.tgz" --registry https://registry.npmjs.org \
    --access public --ignore-scripts --browser=false </dev/null
)

if [[ "$mode" == --publish ]]; then
  status=$(read_registry "$registry_version" "$scratch/npm.json")
  case "$status" in
    200) ;;
    404)
      publish_npm_package
      printf 'npm accepted %s. Waiting for public verification.\n' "$version"
      ;;
    *) printf 'Unexpected npm status %s\n' "$status" >&2; exit 65 ;;
  esac
fi

deadline=$((SECONDS + 900))
wait_for_public_readback "$registry_version" "$scratch/npm.json" "$deadline"
jq -e --arg integrity "$integrity" '.dist.integrity == $integrity' "$scratch/npm.json" >/dev/null
tarball_url=$(jq -er '.dist.tarball' "$scratch/npm.json")
[[ "$tarball_url" == https://registry.npmjs.org/@hiai-gg/docsmint/-/* ]]
wait_for_public_readback "$tarball_url" "$scratch/published.tgz" "$deadline"
published_integrity="sha512-$(openssl dgst -sha512 -binary "$scratch/published.tgz" | openssl base64 -A)"
[[ "$published_integrity" == "$integrity" ]]
bun scripts/publish-native-registry.ts publish
