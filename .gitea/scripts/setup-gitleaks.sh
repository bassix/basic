#!/usr/bin/env bash
# basic · real scanner for the shell self-tests in the Node 24 container.
# Official v8.30.1 release asset sha256 digests verified 2026-10-25.
set -euo pipefail
case "$(uname -m)" in
  x86_64) arch=x64; sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  aarch64) arch=arm64; sum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
  *) echo 'Unsupported gitleaks architecture' >&2; exit 1 ;;
esac
# the CI cache restores /usr/local/bin/gitleaks (#397): the pinned version is not downloaded again
if command -v gitleaks >/dev/null 2>&1 && gitleaks version | grep -q '8\.30\.1'; then
  echo "gitleaks 8.30.1 restored from the cache"
else
curl -fsSL --retry 6 --retry-delay 10 --retry-all-errors -o /tmp/gitleaks.tar.gz \
  "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_$arch.tar.gz"
echo "$sum  /tmp/gitleaks.tar.gz" | sha256sum -c -
tar -xzf /tmp/gitleaks.tar.gz -C /usr/local/bin --no-same-permissions --no-same-owner gitleaks
chmod +x /usr/local/bin/gitleaks
fi
gitleaks version
