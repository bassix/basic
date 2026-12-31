#!/usr/bin/env bash
# basic · Node 24 for actions/cache (including hashFiles) and Yarn in PHP job containers.
# Checksums from nodejs.org/dist/v24.22.2/SHASUMS256.txt, verified 2026-11-04.
set -euo pipefail
# the prebuilt CI image (docker/ci/, #1067) already has this Node: nothing to download
if command -v node >/dev/null 2>&1 && [ "$(node --version)" = v24.22.2 ] && command -v corepack >/dev/null 2>&1; then
  echo "node v24.22.2 present (prebuilt image or earlier step): no download"
  exit 0
fi
case "$(uname -m)" in
  x86_64) arch=x64; sum=48cc0e21e048790e54c0cf5749c2725005313d652651c40b7a21feb9697aaf75 ;;
  aarch64) arch=arm64; sum=eb187837a2230d4047161ac0be008584e16b46f726e9c9490ee35dc6b17d9ba8 ;;
  *) echo 'Unsupported Node architecture' >&2; exit 1 ;;
esac
curl -fsSL --retry 6 --retry-delay 10 --retry-all-errors -o /tmp/node.tar.xz \
  "https://nodejs.org/dist/v24.22.2/node-v24.22.2-linux-$arch.tar.xz"
echo "$sum  /tmp/node.tar.xz" | sha256sum -c -
tar -Jxf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-permissions --no-same-owner
node --version
corepack --version
