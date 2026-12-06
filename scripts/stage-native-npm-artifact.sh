#!/usr/bin/env bash
# Stage a verified BUILD-01 npm archive for the GitHub-hosted publisher.
set -Eeuo pipefail
umask 077
cd "${1:?Usage: stage-native-npm-artifact.sh <verified-receipt-directory>}"

: "${DOCSMINT_GHCR_TOKEN_FILE:?Use the stored GHCR publishing credential}"
[[ -f "$DOCSMINT_GHCR_TOKEN_FILE" && ! -L "$DOCSMINT_GHCR_TOKEN_FILE" ]]
[[ "$(stat -c '%u %a' -- "$DOCSMINT_GHCR_TOKEN_FILE")" == "$(id -u) 600" ]]

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
registry_config="$tmp/auth.json"
account=$(GH_TOKEN="$(< "$DOCSMINT_GHCR_TOKEN_FILE")" gh api user --jq '.login')
oras login ghcr.io --registry-config "$registry_config" --username "$account" \
  --password-stdin < "$DOCSMINT_GHCR_TOKEN_FILE" >&2

# The tag is derived from both files. Actions only pulls the returned manifest digest.
bundle=$(sha256sum package.tgz result.tsv | sha256sum | cut -d ' ' -f1)
oras push --registry-config "$registry_config" --artifact-type application/vnd.docsmint.npm.release.v1 \
  --annotation org.opencontainers.image.source=https://github.com/HiAi-gg/docsmint \
  --format go-template='{{.digest}}' "ghcr.io/hiai-gg/docsmint-npm:sha256-$bundle" \
  package.tgz:application/gzip result.tsv:text/tab-separated-values
