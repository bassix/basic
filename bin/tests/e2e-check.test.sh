#!/bin/bash
# Exercise stack detection and Yarn dispatch without Docker or a real browser.
. "$(dirname "$0")/lib.sh"
CHECK="$T_ROOT/bin/check/e2e.sh"
mkdir -p "$T_DIR/repo/frontend/node_modules" "$T_DIR/stubs"
export BASIC_ROOT="$T_DIR/repo" E2E_REQUIRE_STACK=0
printf '{"scripts":{"e2e":"playwright test"}}\n' > "$BASIC_ROOT/frontend/package.json"
# lib.sh's curl is an API stub; this test needs real HTTP against its disposable server.
real_curl=$(PATH="${PATH#*:}" command -v curl)
ln -s "$real_curl" "$T_DIR/stubs/curl"
cat > "$T_DIR/stubs/docker" <<'STUB'
#!/bin/bash
exit 127
STUB
cat > "$T_DIR/stubs/corepack" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$BASIC_ROOT/yarn-calls"
exit "${E2E_STUB_RC:-0}"
STUB
chmod +x "$T_DIR/stubs/docker" "$T_DIR/stubs/corepack"
export PATH="$T_DIR/stubs:$PATH"
# Bind port zero to reserve a free port; publish it only after the server is listening.
python3 - "$T_DIR/port" <<'PY' > "$T_DIR/server.log" 2>&1 &
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import sys
class Health(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if self.path == '/api/health' else 404)
        self.end_headers()
        self.wfile.write(b'{"status":"ok"}')
server = HTTPServer(('127.0.0.1', 0), Health)
Path(sys.argv[1]).write_text(str(server.server_port))
server.serve_forever()
PY
server_pid=$!
cleanup() {
  if [ -n "$server_pid" ]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$T_DIR"
}
trap cleanup EXIT
for attempt in {1..100}; do
  [ ! -s "$T_DIR/port" ] || break
  sleep 0.05
done
export E2E_BASE_URL="http://127.0.0.1:$(cat "$T_DIR/port")"
# A real reachable server, without Compose, must invoke the normal yarn_run helper.
run bash "$CHECK" --shard=2/2
assert_rc 0 'reachable stack runs without Docker'
assert_contains "$BASIC_ROOT/yarn-calls" 'yarn e2e' 'dispatches e2e through Corepack Yarn'
assert_contains "$BASIC_ROOT/yarn-calls" 'yarn e2e --shard=2/2' 'forwards sharding arguments unchanged'
assert_not_contains "$T_OUT" 'SKIP e2e:' 'browser run is never skipped'
E2E_STUB_RC=1 run bash "$CHECK"
assert_rc 1 'browser runner failures propagate'
assert_contains "$T_ERR" 'corepack yarn playwright install chromium' 'missing-browser installation hint'
printf '{}\n' > "$BASIC_ROOT/frontend/package.json"
E2E_REQUIRE_STACK=1 run bash "$CHECK"
assert_rc 1 'required missing e2e script fails even with a reachable stack'
assert_contains "$T_ERR" 'RED e2e:' 'required missing script is RED'
printf '{"scripts":{"e2e":"playwright test"}}\n' > "$BASIC_ROOT/frontend/package.json"
kill "$server_pid"
wait "$server_pid" 2>/dev/null || true
server_pid=''
run bash "$CHECK"
assert_rc 0 'unreachable optional stack skips'
assert_contains "$T_OUT" "SKIP e2e: no stack is reachable at $E2E_BASE_URL" 'skip names base URL'
assert_contains "$T_OUT" 'make dev-native' 'skip explains how to start the stack'
E2E_REQUIRE_STACK=1 run bash "$CHECK"
assert_rc 1 'unreachable required stack fails'
assert_contains "$T_ERR" 'RED e2e:' 'required unreachable stack is RED'
run bash "$T_ROOT/bin/e2e.sh"
assert_rc 1 'explicit make e2e entry point requires a stack'

# Exercise the real helper's cancellation race without a browser or an authenticated backend.
run node --input-type=module - "$T_ROOT" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

const source = stripTypeScriptTypes(readFileSync(`${process.argv[2]}/frontend/e2e/helpers/styleguide.ts`, 'utf8'))
  .replace(/import\s+[\s\S]*?from\s+'[^']+';/g, '')
  .replace(/export /g, '');
const base = { extend: fixtures => fixtures };
const fixture = runInNewContext(`${source}\ntest.page;`, {
  Error,
  URL,
  browserTest: base,
  plainTest: base,
  process: { env: { E2E_API_URL: 'http://backend.test' } },
  expect: value => ({ toBe: expected => assert.equal(value, expected) }),
});

let handler;
const answers = [];
const page = {
  goto: async url => ({ status: () => answers.shift(), url: () => `http://site.test${url}` }),
  route: async (pattern, callback) => {
    assert.equal(pattern, '**/api/me');
    handler = callback;
  },
};
await fixture({ page }, async used => assert.equal(used, page));

// The guide is opened again while it answers 503, no other page and no other answer.
for (const [url, given, left] of [['/en/styleguide', [503, 503, 200], 0], ['/en/styleguide', [404, 200], 1], ['/en', [503, 200], 1]]) {
  answers.splice(0, answers.length, ...given);
  await page.goto(url);
  assert.equal(answers.length, left, `${url} ${given}`);
}
const response = { status: () => 200 };
const fetch = async options => {
  assert.equal(options.url, 'http://backend.test/api/me');
  return response;
};
await handler({ fetch, fulfill: async options => assert.equal(options.response, response) });

// Complete fetch only after cancellation has already handled the route.
let completeFetch;
const pending = handler({
  fetch: () => new Promise(resolve => { completeFetch = resolve; }),
  fulfill: async () => { throw new Error('route.fulfill: Route is already handled!'); },
});
completeFetch(response);
await pending;

for (const error of [
  new Error('Target closed'),
  new Error('Route is already handled!'),
  new Error('route.fulfill: Route is already handled! extra'),
  'route.fulfill: Route is already handled!',
]) {
  await assert.rejects(handler({ fetch, fulfill: async () => { throw error; } }), caught => caught === error);
}
const fetchError = new Error('route.fulfill: Route is already handled!');
await assert.rejects(handler({
  fetch: async () => { throw fetchError; },
  fulfill: async () => assert.fail('fetch errors must propagate'),
}), caught => caught === fetchError);
await assert.rejects(handler({
  fetch: async () => ({ status: () => 401 }),
  fulfill: async () => assert.fail('a rejected session must not be fulfilled'),
}), assert.AssertionError);
JS
assert_rc 0 'style guide opens again on 503 only, tolerates only an already handled fulfill after cancellation and keeps session assertions'
finish
