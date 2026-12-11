#!/usr/bin/env bash
set -euo pipefail

tarball=$(realpath "${1:?Pass the packed public package tarball}")
consumer=$(mktemp -d /tmp/docsmint-npm-consumer.XXXXXX)
trap 'rm -rf "$consumer"' EXIT
cd "$consumer"
printf '{"private":true}\n' > package.json
npm install --ignore-scripts --no-audit --no-fund "$tarball" >/dev/null

node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const bridge = spawn('./node_modules/.bin/docsmint-mcp', {
  env: {
    PATH: process.env.PATH,
    HIAI_DOCS_URL: 'http://127.0.0.1:1',
    HIAI_DOCS_API_KEY: 'synthetic-mcp-test-key',
  },
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: bridge.stdout });
const responses = lines[Symbol.asyncIterator]();
const timeout = setTimeout(() => bridge.kill(), 15_000);
const send = (method, id, params) => bridge.stdin.write(
  JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n'
);

async function result(id) {
  const { done, value } = await responses.next();
  assert.ok(!done, 'MCP bridge closed before replying');
  const response = JSON.parse(value);
  assert.equal(response.id, id);
  assert.equal(response.error, undefined);
  return response.result;
}

try {
  send('initialize', 1, {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'clean npm smoke', version: '1.0.0' },
  });
  assert.ok((await result(1)).serverInfo.name);
  send('notifications/initialized');
  send('tools/list', 2, {});
  assert.ok((await result(2)).tools.some(({ name }) => name === 'read_document'));
  console.log('Clean npm MCP consumer initialized and listed tools');
} finally {
  clearTimeout(timeout);
  lines.close();
  bridge.kill();
}
JS
