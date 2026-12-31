#!/bin/bash
# Prefer Symfony CLI, but retain a usable native API when its host configuration is unavailable.
set -u
port=$1
symfony serve --port="$port" --no-tls --listen-ip=127.0.0.1 && exit 0
echo 'Symfony CLI failed; falling back to php -S with the Symfony front controller.' >&2
exec php -S "127.0.0.1:$port" -t public public/index.php
