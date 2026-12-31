#!/bin/bash
# Component screenshots of the style guide (frontend/e2e/visual): compare or, with --update-snapshots, refresh them.
# The browser, its fonts and the rendering are those of ONE pinned container image on every machine and in CI (#391), so
# the reference files in frontend/e2e/visual/__screenshots__ (a build-out: frontend/libs/project/e2e/visual/__screenshots__, #1311) carry no platform suffix. Never use a natively installed
# browser for these tests.
#   make e2e-visual                              compare
#   make e2e-visual ARGS="--update-snapshots"    refresh the references
#   make e2e-visual ARGS="--grep header"         any other Playwright argument
# On the host this script starts the image with the repository mounted; the dependencies live in named volumes (the
# native binaries of macOS node_modules do not run in Linux). Inside the container (E2E_VISUAL_INSIDE=1, also the CI
# job) it builds the public app, starts its SSR server and runs the Playwright project `visual`.
set -eu -o pipefail

# Playwright version of frontend/yarn.lock + "-noble", pinned by the digest of the multi-architecture manifest. The same
# reference is in .gitea/workflows/ci.yml and docs/versions.md; change all three together.
IMAGE='mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27'
# `docker run` refuses tag plus digest when it has to pull; the digest alone names the same image.
IMAGE_BY_DIGEST="${IMAGE%%:*}@${IMAGE##*@}"
PORT=10242

root=$(cd "$(dirname "$0")/.." && pwd)
BASIC_ROOT=${BASIC_ROOT:-$root}

# Reference folder (#1311), relative to frontend/e2e. The starter keeps its own; a build-out (.starter.lock, the marker of
# bin/starter-init.sh) owns its references in frontend/libs/project/e2e/visual/__screenshots__, a build-out path that
# starter updates never touch. The marker and the references are read under BASIC_ROOT (the checkout itself unless a test names another). A build-out never compares against starter pixels: its tokens differ, so it could not match.
snap_dir='visual/__screenshots__'
if [ -f "$BASIC_ROOT/.starter.lock" ]; then
  snap_dir='../libs/project/e2e/visual/__screenshots__'
  updating=0
  for arg in "$@"; do
    case "$arg" in --update-snapshots | --update-snapshots=* | -u) updating=1 ;; esac
  done
  if [ "$updating" = 0 ] && ! compgen -G "$BASIC_ROOT/frontend/e2e/$snap_dir/*.png" >/dev/null; then
    echo 'e2e-visual: no build-out baselines yet in frontend/libs/project/e2e/visual/__screenshots__; skipped (green). Create them with: make e2e-visual ARGS="--update-snapshots"'
    exit 0
  fi
fi
export E2E_VISUAL_SNAPSHOT_DIR="$snap_dir"
if [ "${E2E_VISUAL_PLAN:-0}" = 1 ]; then
  [ -z "${CI:-}" ] || { echo 'RED e2e-visual: E2E_VISUAL_PLAN is a test hook and is refused in CI' >&2; exit 1; }
  echo "snapshot_dir=$snap_dir"
  exit 0
fi

. "$root/bin/lib/resource-gate.sh"
if [ "${E2E_VISUAL_INSIDE:-0}" != 1 ]; then
  command -v docker >/dev/null || { echo 'RED e2e-visual: docker is not installed' >&2; exit 1; }
  docker info >/dev/null 2>&1 || { echo 'RED e2e-visual: the Docker daemon is not running' >&2; exit 1; }
  # one volume set per checkout: worktrees must not share node_modules
  key=$(printf '%s' "$root" | cksum | cut -d' ' -f1)
  resource_gate "Visual container" || exit 1
  exec docker run --rm --init --ipc=host \
    -v "$root:/work" \
    -v "basic-visual-node-modules-$key:/work/frontend/node_modules" \
    -v "basic-visual-angular-cache-$key:/work/frontend/.angular" \
    -v "basic-visual-yarn-$key:/root/.yarn" \
    -e E2E_VISUAL_INSIDE=1 -e E2E_VISUAL_SNAPSHOT_DIR -e CI="${CI:-}" \
    -e RESOURCE_GATE_DISABLED -e RESOURCE_GATE_LOAD_PER_CORE \
    -e RESOURCE_GATE_MIN_MEMORY_GB -e RESOURCE_GATE_MIN_DISK_GB \
    -e RESOURCE_GATE_MAX_WAIT -e RESOURCE_GATE_POLL -e RESOURCE_GATE_SWAP_SAMPLE \
    -e RESOURCE_GATE_WORKTREES_WARN -e AI_CODEX_LOCK_SLOTS \
    -w /work "$IMAGE_BY_DIGEST" bash bin/e2e-visual.sh "$@"
fi

cd "$root/frontend"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 YARN_ENABLE_TELEMETRY=0 E2E_VISUAL=1
resource_gate "Visual dependencies" || exit 1
corepack yarn install --immutable
resource_gate "Visual build" || exit 1
corepack yarn build:public

# Only the synthetic screenshot session is served; other API calls retain the examples' fallback behavior.
mkdir -p tmp/e2e
node e2e/server/styleguide-api.mjs >tmp/e2e/visual-api-url &
visual_api=$!
for _ in $(seq 1 50); do
  [ ! -s tmp/e2e/visual-api-url ] || break
  sleep 0.1
done
SSR_API_BASE_URL=$(cat tmp/e2e/visual-api-url)
export SSR_API_BASE_URL
export SSR_PORT="$PORT" NG_ALLOWED_HOSTS=localhost
node dist/public/server/server.mjs >"/tmp/visual-server.log" 2>&1 &
server=$!
trap 'kill "$server" "$visual_api" 2>/dev/null || true; rm -f "/tmp/visual-server.log" tmp/e2e/visual-api-url' EXIT

for _ in $(seq 1 60); do
  curl -fsS "http://localhost:$PORT/en" >/dev/null 2>&1 && break
  kill -0 "$server" 2>/dev/null || { cat "/tmp/visual-server.log" >&2; echo 'RED e2e-visual: the SSR server stopped' >&2; exit 1; }
  sleep 1
done
curl -fsS "http://localhost:$PORT/en" >/dev/null || { cat "/tmp/visual-server.log" >&2; echo 'RED e2e-visual: the SSR server does not answer' >&2; exit 1; }

export E2E_BASE_URL="http://localhost:$PORT"
resource_gate "Visual Playwright" || exit 1
# Playwright's compiled-spec cache lives in the ignored frontend/tmp, never in the temporary directory (#1895).
PWTEST_CACHE_DIR=tmp/e2e/transform-cache corepack yarn playwright test --config e2e/playwright.config.ts --project=visual "$@"
