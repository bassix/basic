#!/bin/bash
# Exercise the old-image branch without a daemon. The first HTTP probe would
# mean that the recreation test missed the outdated migration set.
set -u
. "$(dirname "$0")/lib.sh"

run bash -c '
  docker() {
    case "$1" in
      exec)
        if [ "$3" = test ] && [ "$4" = -f ] && [ "$5" = /var/www/html/backend/migrations/sqlite/core/Version20261222210000.php ]; then
          return 1
        fi
        echo "Unexpected container command" >&2
        return 2 ;;
      image|network|run|rm) return 0 ;;
      *) return 2 ;;
    esac
  }
  sleep() { return 0; }
  . "$0"
' "$T_ROOT/bin/tests/nginx-php-recreate.test.sh"
assert_rc 1 'a stale PHP image fails the check'
assert_eq 1 "$(grep -c '  FAIL ' "$T_OUT")" 'one failure explains the missing migration'
assert_contains "$T_OUT" 'Outdated PHP image' 'names the stale image'
assert_contains "$T_OUT" 'media_asset.public_name' 'names the missing column'
assert_contains "$T_OUT" 'DOCKER_MODE=prod make build ARGS=php' 'gives the production rebuild command'
assert_not_contains "$T_ERR" 'Unexpected container command' 'stops before the HTTP probes'
finish
