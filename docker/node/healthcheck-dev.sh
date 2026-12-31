#!/bin/sh
# Health of the node dev container: every dev server that start-dev launched must still listen.
# Cheap by design: one request to the public /healthz and a TCP connect to the admin port; no page build is triggered.
set -u
wget -q -O /dev/null "http://127.0.0.1:${SSR_PORT:-4000}/healthz" || { echo 'public dev server is not answering' >&2; exit 1; }
# start-dev starts the admin watch under the same conditions (no combined start:docker launcher, admin project present).
if node -e 'process.exit(typeof require("./package.json").scripts?.["start:docker"] === "string" ? 0 : 1)'; then exit 0; fi
if node -e 'try { process.exit(require("./angular.json").projects.admin ? 0 : 1) } catch { process.exit(1) }'; then
  nc -z 127.0.0.1 4201 || { echo 'admin dev server is gone' >&2; exit 1; }
fi
