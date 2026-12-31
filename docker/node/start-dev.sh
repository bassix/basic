#!/bin/sh
# Angular CLI provides SSR and hot reload in one watcher.
set -eu
if node -e 'process.exit(typeof require("./package.json").scripts?.["start:docker"] === "string" ? 0 : 1)'; then
  exec yarn start:docker
fi
# Keep each Angular watcher to one TypeScript compilation thread and two transformer workers (#1906).
export NG_BUILD_PARALLEL_TS="${NG_BUILD_PARALLEL_TS:-0}"
export NG_BUILD_MAX_WORKERS="${NG_BUILD_MAX_WORKERS:-2}"
# Each dev server also gets its own V8 heap cap, so a runaway server dies of a heap error alone instead of the kernel OOM
# killer picking a server of the container (#513). 2.5 GiB public and 2 GiB admin carry the rebuild after a pull that
# changes many files (#2857) and stay well within the 10 GiB of the container.
# Build shared tokens before starting both watchers. Public-only workspaces need no supervisor.
if node -e 'try { process.exit(require("./angular.json").projects.admin ? 0 : 1) } catch { process.exit(1) }'; then
  yarn tokens:build
  exec node "$(dirname "$0")/start-dev-supervisor.mjs"
fi
NODE_OPTIONS="--max-old-space-size=${DEV_PUBLIC_HEAP_MB:-2560}" exec yarn start:public --host 0.0.0.0 --port 4000 --poll 1000 --proxy-config proxy.conf.mjs
