#!/usr/bin/env bash
# Run in a disposable checkout, with a dedicated rootless Docker daemon.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
sha=$(git rev-parse HEAD)
receipts=$(realpath -m "${DOCSMINT_CI_RECEIPTS:?Set a receipt directory outside the checkout}")
case "$receipts/" in "$PWD/"*) echo "Receipts must be outside the checkout" >&2; exit 64;; esac
mkdir -p "$receipts"
tmp=$(mktemp -d "$receipts/work.XXXXXXXX")
started=$(date -u +%FT%TZ)
finish() {
  local status=$?
  trap - EXIT
  printf '%s\t%s\t%s\t%s\t%s\n' "$sha" "$(hostname)" "$started" "$(date -u +%FT%TZ)" "$status" > "$receipts/result.tsv.tmp"
  mv -- "$receipts/result.tsv.tmp" "$receipts/result.tsv"
  rm -rf -- "$tmp"
  exit "$status"
}
trap finish EXIT
export CI=true
export PATH="$tmp:$HOME/.bun/bin:$PATH"
test "$(bun --version)" = 1.4.5
docker info --format '{{json .SecurityOptions}}' | grep -q rootless
printf 'DocsMint OSS CI | %s | %s\n' "$(hostname)" "$sha"

scan_image() {
  local component=$1
  local scanner=ghcr.io/aquasecurity/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
  docker save "hiai-docs/$component:ci-$sha" -o "$tmp/$component.tar"
  docker run --rm -v "$tmp:/scan:ro" -v "$receipts:/reports" -v docsmint-trivy-db:/root/.cache/trivy "$scanner" image \
    --input "/scan/$component.tar" --scanners vuln --format sarif --ignore-unfixed --severity CRITICAL,HIGH --output "/reports/trivy-$component.sarif"
  docker run --rm -v "$tmp:/scan:ro" -v "$receipts:/reports" -v docsmint-trivy-db:/root/.cache/trivy "$scanner" image \
    --input "/scan/$component.tar" --scanners vuln --format json --ignore-unfixed --severity CRITICAL --output "/reports/trivy-$component-critical.json"
  rm -- "$tmp/$component.tar"
}


echo 'Frozen Install, Security, Version, Workflow, and Evidence'
(
  (
    bun run release:check:clean
  )
  (
    bun install --frozen-lockfile
  )
  (
    bun run release:check:audit
  )
  (
    bun run release:check:secrets
  )
  (
    bun run scripts/release-version-validator.ts "v$(node -p "require('./package.json').version")"
  )
  (
    bun run release:check:workflow
  )
  (
    bun run release:check:contract-evidence
  )
)

echo Lint
(
  (
    bun audit --production
  )
  (
    bun run lint
  )
)

echo Typecheck
(
  (
    bun run typecheck
  )
)

echo 'Unit & Contract Tests'
(
  export BETTER_AUTH_SECRET="test-secret-key-minimum-32-chars-long"
  export BETTER_AUTH_URL="http://localhost:50700"
  export NODE_ENV="test"
  (
    bun run release:check:audit
  )
  (
    bun run test:unit
  )
  (
    bun run test:contract
  )
  (
    bun run --filter '@hiai-docs/mcp-server' test:contract:generate-client
  )
)

echo 'Build Every Workspace'
(
  (
    bun run --sequential --filter '*' build
  )
  (
    bun --no-env-file run test:package:artifacts
  )
)

echo 'Clean Bun Consumer'
(
  (
    bun install --frozen-lockfile
    cd packages/sdk && bun run build && bun run typecheck
    cd ../cli && bun run typecheck
    cd ../mcp-server && bun run typecheck
  )
  (
    bun --no-env-file run test:package:artifacts
  )
  (
    bun run scripts/verify-packed-package.ts
    mapfile -t tarballs < <(find build -path 'build/packed-package-*/tarballs/hiai-gg-docsmint-*.tgz')
    [[ ${#tarballs[@]} == 1 ]]
    install -m 0600 "${tarballs[0]}" "$receipts/package.tgz"
    (cd "$receipts" && sha512sum package.tgz > package.sha512)
  )
  (
    bash scripts/test-public-package-consumer.sh
    bash scripts/test-npm-mcp-consumer.sh "$receipts/package.tgz"
  )
)

echo 'Required PostgreSQL Integrations'
(
  fixture_db_password=$(openssl rand -hex 24)
  export PIPELINE_RLS_TEST_DATABASE_URL="postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test"
  export LIFECYCLE_TEST_DATABASE_URL="postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test"
  export CONTENT_ACCESS_TEST_DATABASE_URL="postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test"
  export DOCSMINT_CONTRACT_DATABASE_URL="postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test"
  export DATABASE_URL="postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test"
  export REDIS_URL="redis://127.0.0.1:6384/0"
  trap 'docker rm -f "pg-$$" "redis-$$" >/dev/null 2>&1 || true' EXIT
  (
    docker build -t hiai-postgres:18-custom ./postgres
  )
  (
    docker run -d --name "pg-$$" \
      -e POSTGRES_DB=hiai_docs_test \
      -e POSTGRES_USER=aiuser \
      -e POSTGRES_PASSWORD="${fixture_db_password}" \
      -e HIAI_APP_PASSWORD=test-runtime-password \
      -p 127.0.0.1:5432:5432 \
      hiai-postgres:18-custom
    # Wait for ready
    for i in $(seq 1 30); do
      if docker exec "pg-$$" pg_isready -U aiuser -d hiai_docs_test; then
        echo "Postgres ready"
        exit 0
      fi
      sleep 2
    done
    echo "Postgres failed to start"
    docker logs "pg-$$"
    exit 1
  )
  (
    docker run -d --name "redis-$$" -p 127.0.0.1:6384:6379 redis:8-alpine
    for i in $(seq 1 15); do
      if docker exec "redis-$$" redis-cli ping | grep PONG; then
        echo "Redis ready"
        exit 0
      fi
      sleep 1
    done
    echo "Redis failed to start"
    docker logs "redis-$$"
    exit 1
  )
  (
    export MIGRATION_DATABASE_URL=postgresql://aiuser:${fixture_db_password}@localhost:5432/hiai_docs_test
    cd packages/db && bun run db:migrate
  )
  (
    bun run build:sdk
  )
  (
    set -euo pipefail
    bun run test:integration 2>&1 | tee /tmp/docsmint-required-integrations.log
    for suite in \
      "pipeline tenant RLS integration" \
      "lifecycle operation persistence integration" \
      "re-embed delete parent-row lock integration" \
      "embedding context migration integration" \
      "document list filters execute with inherited categories and scoped totals on PostgreSQL" \
      "Better Auth account compatibility integration" \
      "Better Auth registers and signs in the same PostgreSQL account" \
      "published SDK 2.0.4 performs legacy REST CRUD and folder/tag filtering on the real backend" \
      "recursive folder category resolution executes on PostgreSQL" \
      "occupied replay keys distinguish authorized replay from a non-disclosing conflict" \
      "authorizes grandparent-inherited category documents and excludes foreign graph IDs" \
      "query changes the matching graph neighbors and ranks exact titles first" \
      "finds direct and two-level effective-category documents in owner and workspace tenants" \
      "holds deterministic descendant locks through the document snapshot" \
      "keeps concurrent observers isolated and preserves client ownership" \
      "contains observer failures and never exposes query parameters" \
      "does not install PostgreSQL debug instrumentation unless requested" \
      "PUT write-hold keeps cleanup unclaimable until storage write activation" \
      "workspace duplicate quota exhaustion rejects before copied attachments exist" \
      "confirm lease blocks cleanup of source or final WebP" \
      "account purge pages attachments beyond the cleanup batch size" \
      "restore and hard purge serialize on the document pipeline lock without deadlock" \
      "terminal quota rejection retires cleanup instead of retrying forever" \
      "rejected-confirm exact drain ignores a backlog larger than one page" \
      "account purge and attachment mutation serialize without deadlock"; do
      grep --fixed-strings "$suite" /tmp/docsmint-required-integrations.log >/dev/null
    done
    if grep -Eq '\(skip\)|[1-9][0-9]* skip' /tmp/docsmint-required-integrations.log; then
      echo "Required integration suite reported skipped coverage"
      exit 1
    fi
    echo "Required integration behavior cases: 31; skipped: 0"
  )
)

echo 'Docker Build & Scan'
(
  export DB_PASSWORD="ci-database-password"
  export HIAI_APP_PASSWORD="ci-runtime-password"
  export BETTER_AUTH_SECRET="ci-better-auth-secret-32-characters"
  export CSRF_SECRET="ci-csrf-secret-32-characters-long"
  export STORAGE_SECRET_KEY="ci-storage-secret-32-characters-long"
  export STORAGE_INTERNAL_ENDPOINT_URL="http://seaweedfs:8333"
  export STORAGE_PUBLIC_ENDPOINT_URL="https://storage.release.invalid"
  export WEBHOOK_SECRET="ci-webhook-secret-32-characters-long"
  export HIAI_DOCS_API_KEY="ci-admin-api-key-non-placeholder"
  export API_KEY_ENCRYPTION_SECRET="ci-api-key-encryption-secret-32-chars"
  export OWNER_ID="00000000-0000-4000-8000-000000000700"
  export GRAPH_EXTRACT_ENABLED="false"
  export GRAPH_SEARCH_ENABLED="false"
  export RELEASE_COMMIT="$sha"
  export COMPOSE_PROJECT_NAME="docsmint-release-docker-$$-1"
  export RELEASE_DOCKER_EVIDENCE_DIRECTORY="build/release-evidence/docker-smoke"
  trap 'docker compose --env-file /dev/null down --volumes --remove-orphans' EXIT
  (
    docker compose --env-file /dev/null config --quiet
  )
  (
    sh scripts/check-compose-port-contract.sh
  )
  docker build --label "org.opencontainers.image.revision=$sha" --label org.opencontainers.image.source=https://github.com/HiAi-gg/docsmint  -f Dockerfile.backend -t "hiai-docs/api:ci-$sha" .
  docker build --label "org.opencontainers.image.revision=$sha" --label org.opencontainers.image.source=https://github.com/HiAi-gg/docsmint --build-arg "PUBLIC_APP_ID=docsmint" --build-arg "PUBLIC_DEPLOYMENT_ID=ci-$sha" -f frontend/Dockerfile -t "hiai-docs/web:ci-$sha" .
  docker build --label "org.opencontainers.image.revision=$sha" --label org.opencontainers.image.source=https://github.com/HiAi-gg/docsmint  -f Dockerfile.caddy -t "hiai-docs/caddy:ci-$sha" .
  (
    set -euo pipefail
    docker tag hiai-docs/api:ci-$sha docsmint-api:local
    docker tag hiai-docs/web:ci-$sha docsmint-web:local
    bun run release:check:docker-smoke
    curl --fail --silent --show-error http://127.0.0.1:50700/api/health
    curl --fail --silent --show-error http://127.0.0.1:50701/login >/dev/null
    bun run scripts/verify-http-mcp-ingress.ts
  )
  # BuildKit retains its layer cache in the dedicated native daemon.
  scan_image api
  scan_image web
  if [[ -d build/release-evidence ]]; then cp -a build/release-evidence "$receipts/docker-build"; fi
)

echo 'Required Live REST, SDK, Search, and MCP Contract'
(
  export DB_PASSWORD
  DB_PASSWORD=$(openssl rand -hex 24)
  export SEAWEEDFS_MAX_VOLUMES="16"
  export HIAI_APP_PASSWORD
  HIAI_APP_PASSWORD=$(openssl rand -hex 24)
  export DATABASE_URL="postgresql://hiai_app:${HIAI_APP_PASSWORD}@127.0.0.1:5437/hiai_docs"
  export DOCSMINT_CONTRACT_DATABASE_URL="postgresql://hiai_app:${HIAI_APP_PASSWORD}@127.0.0.1:5437/hiai_docs"
  export PIPELINE_RLS_TEST_DATABASE_URL="postgresql://aiuser:${DB_PASSWORD}@127.0.0.1:5437/hiai_docs"
  export LIFECYCLE_TEST_DATABASE_URL="postgresql://aiuser:${DB_PASSWORD}@127.0.0.1:5437/hiai_docs"
  export API_PORT="50710"
  export DOCSMINT_CONTRACT_BASE_URL="http://127.0.0.1:50710"
  export BETTER_AUTH_URL="http://127.0.0.1:50710"
  export REDIS_URL="redis://127.0.0.1:6384/13"
  export DOCSMINT_CONTRACT_REDIS_URL="redis://127.0.0.1:6384/13"
  export STORAGE_ENDPOINT="127.0.0.1"
  export STORAGE_PORT="50702"
  export STORAGE_INTERNAL_ENDPOINT_URL="http://127.0.0.1:50702"
  export STORAGE_PUBLIC_ENDPOINT_URL="http://127.0.0.1:50702"
  export DOCSMINT_CONTRACT_STORAGE_URL="http://127.0.0.1:50702"
  export STORAGE_ACCESS_KEY="hiai-docs"
  export STORAGE_SECRET_KEY="ci-live-storage-secret-32-characters"
  export STORAGE_BUCKET="hiai-docs"
  export STORAGE_FORCE_PATH_STYLE="true"
  export BETTER_AUTH_SECRET="ci-live-better-auth-secret-32-characters"
  export CSRF_SECRET="ci-live-csrf-secret-32-characters-long"
  export WEBHOOK_SECRET="ci-live-webhook-secret-32-characters-long"
  export HIAI_DOCS_API_KEY="ci-live-admin-api-key-non-placeholder"
  export API_KEY_ENCRYPTION_SECRET="ci-live-api-key-encryption-secret-32-chars"
  export OWNER_ID="00000000-0000-4000-8000-000000000700"
  export DOCSMINT_WORKSPACE_ENABLED="true"
  export DOCSMINT_WORKSPACE_ISSUER="docsmint-release-ci"
  export DOCSMINT_WORKSPACE_SECRET="ci-live-workspace-secret-32-characters"
  export DOCSMINT_CONTRACT_EMBEDDING_URL="http://127.0.0.1:50711/v1"
  export EMBEDDING_BASE_URL="http://127.0.0.1:50711/v1"
  export EMBEDDING_API_KEY="ci-live-embedding-fixture-key"
  export EMBEDDING_MODEL="task2-contract-embedding"
  export GRAPH_EXTRACT_ENABLED="false"
  export GRAPH_SEARCH_ENABLED="true"
  export COMPOSE_PROJECT_NAME="docsmint-live-$$"
  trap 'docker compose --env-file /dev/null down --volumes --remove-orphans' EXIT
  (
    set -euo pipefail
    docker compose --env-file /dev/null up --detach --wait postgres redis seaweedfs
    docker compose --env-file /dev/null run --rm --no-deps migrate
    docker compose --env-file /dev/null ps --all
  )
  (
    bun run test:contract:scoped-live
  )
  if [[ -d build/release-evidence ]]; then cp -a build/release-evidence "$receipts/scoped-live-integration"; fi
)

echo 'Agent Browser Lightpanda Desktop and Mobile'
(
  export DB_PASSWORD="ci-browser-database-password"
  export HIAI_APP_PASSWORD="ci-browser-runtime-password"
  export BETTER_AUTH_SECRET="ci-browser-better-auth-secret-32-characters"
  export CSRF_SECRET="ci-browser-csrf-secret-32-characters"
  export STORAGE_SECRET_KEY="ci-browser-storage-secret-32-characters"
  export STORAGE_INTERNAL_ENDPOINT_URL="http://seaweedfs:8333"
  export STORAGE_PUBLIC_ENDPOINT_URL="https://storage.release.invalid"
  export WEBHOOK_SECRET="ci-browser-webhook-secret-32-characters"
  export HIAI_DOCS_API_KEY="ci-browser-admin-api-key-non-placeholder"
  export API_KEY_ENCRYPTION_SECRET="ci-browser-api-key-encryption-secret-32-chars"
  export OWNER_ID="00000000-0000-4000-8000-000000000700"
  export GRAPH_EXTRACT_ENABLED="false"
  export GRAPH_SEARCH_ENABLED="false"
  export AGENT_BROWSER_ENGINE="lightpanda"
  export LIGHTPANDA_DISABLE_TELEMETRY="true"
  export RELEASE_COMMIT="$sha"
  export COMPOSE_PROJECT_NAME="docsmint-release-browser-$$-1"
  export RELEASE_DOCKER_EVIDENCE_DIRECTORY="build/release-evidence/docker-smoke"
  export RELEASE_EVIDENCE_DIRECTORY="build/release-evidence/browser"
  trap 'docker compose --env-file /dev/null down --volumes --remove-orphans' EXIT
  (
    bun add --global agent-browser@0.34.0
  )
  (
    curl --fail --location --silent --show-error \
      https://github.com/lightpanda-io/browser/releases/download/0.3.7/lightpanda-x86_64-linux \
      --output "$tmp/lightpanda"
    chmod +x "$tmp/lightpanda"
    echo "895339b02205171a181dde743ae0068bb4564884076feac8482baca9c212aa5a  $tmp/lightpanda" | sha256sum --check
    lightpanda version
  )
  (
    set -euo pipefail
    # Vite and the API build can exceed the shared BUILD-01 memory limit together.
    COMPOSE_PARALLEL_LIMIT=1 docker compose --env-file /dev/null build
    bun run release:check:docker-smoke
    curl --fail --silent --show-error http://127.0.0.1:50700/api/health
    curl --fail --silent --show-error http://127.0.0.1:50701/login >/dev/null
    bun run scripts/verify-http-mcp-ingress.ts
  )
  (
    bun run release:check:browser
  )
  if [[ -d build/release-evidence ]]; then cp -a build/release-evidence "$receipts/browser-e2e"; fi
)
printf "PASS OSS %s %s\n" "$(hostname)" "$sha"
