#!/usr/bin/env bash
# basic · Composer 2.10.3 (sha256 pinned) for job containers; shared by setup-php.sh and the lean audit job (#389).
set -euo pipefail
# the prebuilt CI image (docker/ci/, #1067) already has this Composer: nothing to download
# (captured first: `| grep -q` would end the pipe early and fail under pipefail)
composer_version=$(composer --version 2>/dev/null || true)
if [[ "$composer_version" == *"Composer version 2.10.3 "* ]]; then
  echo "composer 2.10.3 present: no download"
  exit 0
fi
curl -fsSL --retry 6 --retry-delay 10 --retry-all-errors -o /usr/local/bin/composer https://getcomposer.org/download/2.10.3/composer.phar
echo "7a2d379d5b8ffdaa028580ef26494c36d2feef4b178d3dd1473a4dbc5e17c8d6  /usr/local/bin/composer" | sha256sum -c -
chmod +x /usr/local/bin/composer
composer --version
