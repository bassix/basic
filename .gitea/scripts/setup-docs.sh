#!/usr/bin/env bash
# basic · pinned documentation tools from docs/versions.md, no project dependency changes.
# Lychee hashes verified against the official release asset digests on 2026-10-25. The static musl build is used
# because the node:24 (Debian bookworm) job image has a glibc older than the gnu build requires.
set -euo pipefail
case "$(uname -m)" in
  x86_64) arch=x86_64; sum=73657a111819a30c47c08352896796f23d64e4eb2b3ed39b6d32149241566fc5 ;;
  aarch64) arch=aarch64; sum=5d0b0e3aeab240f41920c633a6eaf97599be6eedda034b36e858ede7dba5e535 ;;
  *) echo 'Unsupported Lychee architecture' >&2; exit 1 ;;
esac
# the CI cache restores /usr/local/bin/lychee (#397): the pinned version is not downloaded again
if command -v lychee >/dev/null 2>&1 && lychee --version | grep -q ' 0\.24\.2$'; then
  echo "lychee 0.24.2 restored from the cache"
else
curl -fsSL --retry 6 --retry-delay 10 --retry-all-errors -o /tmp/lychee.tar.gz \
  "https://github.com/lycheeverse/lychee/releases/download/lychee-v0.24.2/lychee-$arch-unknown-linux-musl.tar.gz"
echo "$sum  /tmp/lychee.tar.gz" | sha256sum -c -
tar -xzf /tmp/lychee.tar.gz -C /usr/local/bin --no-same-permissions --no-same-owner \
  --strip-components=1 "lychee-$arch-unknown-linux-musl/lychee"
chmod +x /usr/local/bin/lychee
fi
lychee --version
# the prebuilt CI image (docker/ci/Dockerfile, #1067) carries markdownlint-cli2 as a global npm package: nothing to fetch
# (captured first: `| grep -q` would end the pipe early and fail under pipefail)
mdl_help=$(markdownlint-cli2 --help 2>&1 || true)
if command -v markdownlint-cli2 >/dev/null 2>&1 && [[ "$mdl_help" == *"markdownlint-cli2 v0.24.0 "* ]]; then
  echo "markdownlint-cli2 0.24.0 present (prebuilt image): no download"
  exit 0
fi
# Select Yarn explicitly: the repository root has no packageManager field.
corepack enable
export YARN_NODE_LINKER=node-modules
repo=$(cd "$(dirname "$0")/../.." && pwd)
yarn_version=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).packageManager' "$repo/frontend/package.json")
"$repo/.gitea/scripts/net-retry.sh" corepack "$yarn_version" dlx markdownlint-cli2@0.24.0 --version
printf '#!/bin/bash\nexec env YARN_NODE_LINKER=node-modules corepack %q dlx markdownlint-cli2@0.24.0 "$@"\n' "$yarn_version" > /usr/local/bin/markdownlint-cli2
chmod +x /usr/local/bin/markdownlint-cli2
