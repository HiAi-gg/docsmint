#!/usr/bin/env bash
# Run on the operator host. Build artifacts come from the trusted BUILD-01 job.
set -Eeuo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
sha=${1:?Usage: publish-native.sh <main-sha> <BUILD-01-job-id> [--publish]}
job=${2:?Successful BUILD-01 job required}
mode=${3:---check}
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$job" =~ ^oss-$sha-[0-9]{8}T[0-9]{6}Z$ ]]
[[ "$mode" == --check || "$mode" == --publish ]]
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

status=$(curl -sS --max-time 30 -o "$scratch/npm.json" -w '%{http_code}' "$registry_version")
case "$status" in
  200) jq -e --arg integrity "$integrity" '.dist.integrity == $integrity' "$scratch/npm.json" >/dev/null ;;
  404)
    npm whoami --registry https://registry.npmjs.org >/dev/null
    npm publish "$scratch/package.tgz" --registry https://registry.npmjs.org --access public --ignore-scripts
    for attempt in $(seq 1 36); do
      if curl -fsS --max-time 15 "$registry_version" > "$scratch/npm.json"; then break; fi
      sleep 5
    done
    jq -e --arg integrity "$integrity" '.dist.integrity == $integrity' "$scratch/npm.json" >/dev/null
    ;;
  *) printf 'Unexpected npm status %s\n' "$status" >&2; exit 65 ;;
esac
tarball_url=$(jq -er '.dist.tarball' "$scratch/npm.json")
[[ "$tarball_url" == https://registry.npmjs.org/@hiai-gg/docsmint/-/* ]]
published_integrity="sha512-$(curl -fsS --max-time 45 "$tarball_url" | openssl dgst -sha512 -binary | openssl base64 -A)"
[[ "$published_integrity" == "$integrity" ]]
bun scripts/publish-native-registry.ts publish
