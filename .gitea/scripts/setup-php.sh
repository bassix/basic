#!/usr/bin/env bash
# basic · (issue #25) prepares php:8.5-cli for backend jobs.
# Keeps the runner tar/chmod workaround, serial builds and download retries. Installs the bundled runtime
# extensions of docker/php/Dockerfile plus SQLite. No pcov: phpunit.dist.xml has no coverage reports.
# IMAP uses the runtime image's pinned PECL version. Composer 2.10.3 is sha256 pinned.
set -euo pipefail
# no `… | head` under pipefail: the writer would die of SIGPIPE (exit 141) at random
php -r 'echo PHP_VERSION, PHP_EOL;'
EXTENSIONS='intl pdo_mysql pdo_pgsql pdo_sqlite sodium zip gd bcmath exif pcntl'
# the step runs with `-o pipefail`: `php -m | grep -q` lets grep exit on the first match and php die of
# SIGPIPE (exit 141), which looked like a randomly "missing" extension; list once into a file
php_has() { php -m >/tmp/php-modules 2>/dev/null; grep -qx "$1" /tmp/php-modules; }
# Fast path (#1067): the prebuilt CI image (docker/ci/Dockerfile) was built by this very script, so every extension, the
# c-client runtime library and Composer are there already. `php -m` lists an extension only when it loads, so this check
# is true exactly when nothing is left to install; a stock php:8.5-cli, or one with only a restored extension cache but
# without the apt libraries, falls through to the full setup below.
ready=1
for ext in $EXTENSIONS imap; do php_has "$ext" || ready=0; done
if [ "$ready" = 1 ] && command -v git >/dev/null 2>&1 &&
  php -r 'exit((imagetypes() & (IMG_JPG | IMG_PNG | IMG_WEBP | IMG_AVIF)) === (IMG_JPG | IMG_PNG | IMG_WEBP | IMG_AVIF) ? 0 : 1);' 2>/dev/null; then
  echo "PHP extensions, git and c-client present (prebuilt image): no setup"
  "$(dirname "$0")/setup-composer.sh"
  git --version
  exit 0
fi
# keep the downloaded packages: CI caches /var/cache/apt/archives (#397); the image's docker-clean hook would delete them
rm -f /etc/apt/apt.conf.d/docker-clean
echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' >/etc/apt/apt.conf.d/keep-downloaded-packages
# The pinned PHP CLI image is Debian trixie, which no longer packages UW c-client. The signed Debian bookworm
# archive supplies only its three build/runtime packages. All other dependencies stay on trixie; pin exact versions
# per architecture so an unrelated bookworm package or later c-client rebuild cannot enter the CI image.
printf '%s\n' 'deb https://deb.debian.org/debian bookworm main' >/etc/apt/sources.list.d/basic-imap-bookworm.list
printf '%s\n' \
  'Package: libc-client2007e libc-client2007e-dev mlock' \
  'Pin: release n=bookworm' \
  'Pin-Priority: 500' \
  '' \
  'Package: *' \
  'Pin: release n=bookworm' \
  'Pin-Priority: -1' >/etc/apt/preferences.d/basic-imap-bookworm
case "$(dpkg --print-architecture)" in
  amd64) cclient_version='8:2007f~dfsg-7+b2' ;;
  arm64) cclient_version='8:2007f~dfsg-7+b1' ;;
  *) echo 'No pinned c-client package for this CI architecture' >&2; exit 1 ;;
esac
apt-get -o Acquire::Retries=6 update -qq
# libjpeg62-turbo-dev, libpng-dev, libwebp-dev, libavif-dev: the formats supported by GD in the runtime image
DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=6 install -y -qq --no-install-recommends \
  git libicu-dev libpq-dev libsqlite3-dev libzip-dev unzip libkrb5-dev libssl-dev \
  libjpeg62-turbo-dev libpng-dev libwebp-dev libavif-dev \
  "libc-client2007e=$cclient_version" "libc-client2007e-dev=$cclient_version" "mlock=$cclient_version" >/dev/null
# Extensions are compiled only when `php -m` does not list them. After the CI cache of /usr/local/lib/php/extensions and
# /usr/local/etc/php/conf.d is restored (#397) nothing is missing: the PHP source is not even extracted, gd is not
# configured, and only the apt runtime libraries above are installed. A cache miss compiles as before.
missing=0
for ext in $EXTENSIONS; do php_has "$ext" || missing=1; done
if [ "$missing" = 1 ]; then
  # runner finding 2026-10-09 (run 364): docker-php-source's tar fails on this runner with "Cannot change mode …
  # Bad address" (EFAULT on chmod of directories); extract the bundled source once without mode restoration and
  # set the marker docker-php-source checks, so docker-php-ext-install skips its own extraction
  mkdir -p /usr/src/php
  tar -Jxf /usr/src/php.tar.xz -C /usr/src/php --strip-components=1 --no-same-permissions --no-same-owner
  touch /usr/src/php/.docker-extracted
else
  echo "PHP extensions restored from the cache: no compilation"
fi
# one extension per call and single-threaded: parallel builds on this runner raced in libtool
# ("mkdir: cannot create directory 'locale/.libs': File exists") and silently left an extension out
# (runs 364–375); the build log is kept and printed only on failure. php:8.5-cli ships without pdo_sqlite
# (8.4-cli has it); basic uses SQLite locally and all three engines in CI
# Match the runtime image's GD image formats; bundled GD needs them named at configure time.
if ! php_has gd && ! docker-php-ext-configure gd --with-jpeg --with-webp --with-avif >/tmp/ext-gd-configure.log 2>&1; then
  echo "docker-php-ext-configure gd failed:"; tail -n 40 /tmp/ext-gd-configure.log; exit 1
fi
# Also bcmath, exif and pcntl, the other bundled extensions of docker/php/Dockerfile, so CI runs the code
# paths of the production image (exif: orientation of JPEG uploads); imagick (PECL) stays outside
for ext in $EXTENSIONS; do
  php_has "$ext" && continue
  if ! docker-php-ext-install -j1 "$ext" >"/tmp/ext-$ext.log" 2>&1; then
    echo "docker-php-ext-install $ext failed:"; tail -n 40 "/tmp/ext-$ext.log"; exit 1
  fi
  php_has "$ext" || { echo "docker-php-ext-install $ext produced no loadable extension:"; tail -n 40 "/tmp/ext-$ext.log"; exit 1; }
done
for ext in $EXTENSIONS; do
  php_has "$ext" || { echo "PHP extension missing: $ext"; cat /tmp/php-modules; exit 1; }
done
# PECL IMAP is separate from the bundled PHP source. The same version is pinned in docker/php/Dockerfile.
# A warm extension cache includes both imap.so and its conf.d entry; the c-client runtime library is installed above.
if ! php_has imap; then
  if ! printf '\n' | pecl install imap-1.0.3 >/tmp/ext-imap.log 2>&1; then
    echo 'pecl install imap-1.0.3 failed:'; tail -n 40 /tmp/ext-imap.log; exit 1
  fi
  docker-php-ext-enable imap
fi
php_has imap || { echo 'PHP extension missing: imap'; cat /tmp/php-modules; exit 1; }
# every format of the media allowlist that GD decodes in the tests; a missing one fails the job, never a skip
php -r 'foreach (["JPEG" => IMG_JPG, "PNG" => IMG_PNG, "WebP" => IMG_WEBP, "AVIF" => IMG_AVIF] as $n => $t) { if (0 === (imagetypes() & $t)) { fwrite(STDERR, "gd lacks $n\n"); exit(1); } } echo "gd: JPEG, PNG, WebP, AVIF\n";'
"$(dirname "$0")/setup-composer.sh"
git --version
