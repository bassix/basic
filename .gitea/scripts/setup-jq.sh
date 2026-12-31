#!/usr/bin/env bash
# basic · jq 1.7.1 from docs/versions.md for the shell self-tests in the Node 24 container.
# Debian bookworm ships jq 1.6, whose regex engine rejects the redaction rules of bin/lib/journal.sh.
# Official release asset sha256 digests (sha256sum.txt of jq-1.7.1) verified 2026-10-25.
set -euo pipefail
case "$(uname -m)" in
  x86_64) arch=amd64; sum=5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5 ;;
  aarch64) arch=arm64; sum=4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5 ;;
  *) echo 'Unsupported jq architecture' >&2; exit 1 ;;
esac
# the CI cache restores /usr/local/bin/jq (#397): the pinned version is not downloaded again
if command -v jq >/dev/null 2>&1 && [ "$(jq --version)" = jq-1.7.1 ]; then
  echo "jq 1.7.1 restored from the cache"
else
curl -fsSL --retry 6 --retry-delay 10 --retry-all-errors -o /tmp/jq \
  "https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-$arch"
echo "$sum  /tmp/jq" | sha256sum -c -
install -m 0755 /tmp/jq /usr/local/bin/jq
fi
jq --version
