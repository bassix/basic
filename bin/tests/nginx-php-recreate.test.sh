#!/bin/bash
# nginx must find a recreated php container again without a restart (#952). Static guards always run; the live check
# runs the real nginx configuration against a throwaway network (own container names, nothing of a running stack is
# touched) and is skipped when Docker or the basic php/nginx images are missing.
set -u
. "$(dirname "$0")/lib.sh"
conf="$T_ROOT/docker/nginx/default.conf"
nginx_dir="$T_ROOT/docker/nginx"
assert_contains "$conf" 'resolver 127.0.0.11 valid=10s ipv6=off;' 'nginx re-resolves service names through the Docker DNS resolver'
run grep -rnE 'fastcgi_pass +[a-z]+:' "$nginx_dir"
assert_rc 1 'no static fastcgi_pass host:port remains (it would resolve only at nginx start)'
run bash -c 'grep -rh "fastcgi_pass" "$1" | grep -vF "fastcgi_pass \$php_upstream;"' _ "$nginx_dir"
assert_rc 1 'every fastcgi_pass uses the variable upstream'
run grep -rn 'set \$php_upstream php:9000;' "$nginx_dir"
assert_rc 0 'the variable upstream names the php service'

repository=${IMAGE_REPOSITORY:-basic}; tag=${IMAGE_TAG:-dev}
if ! docker image inspect "$repository/php:$tag" "$repository/nginx:$tag" >/dev/null 2>&1; then
  printf '  skip live recreate check: images %s/php:%s and %s/nginx:%s or Docker are not available\n' "$repository" "$tag" "$repository" "$tag"
else
  suffix="t952-$$"; net="basic-$suffix"
  cleanup() { docker rm -f "$suffix-php" "$suffix-nginx" "$suffix-hold" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; }
  trap 'cleanup; rm -rf "$T_DIR"' EXIT
  start_php() { docker run -d --name "$suffix-php" --network "$net" --network-alias php --network-alias node -e APP_PUBLIC_BASE_URL=https://localhost -e DATABASE_URL=sqlite:////tmp/seed.db "$repository/php:$tag" php-fpm >/dev/null; }
  # Status of a request to the media listener 8082 (#864): 502 would mean the php upstream is not found.
  media_status() { docker exec "$suffix-nginx" wget -q -S -O /dev/null "http://127.0.0.1:8082$1" 2>&1 | awk '/HTTP\//{print $2; exit}'; }
  health_status() { docker exec "$suffix-nginx" wget -q -S -O /dev/null http://127.0.0.1/api/health 2>&1 | awk '/HTTP\//{print $2; exit}'; }
  # media_expect <code> <path> <message>: asks again only while the answer is 502 or empty (the php upstream is not resolved yet:
  # every nginx worker re-resolves on its own), at most 12 times, two seconds apart. Any other status is final and fails at once.
  media_expect() {
    local code='' i
    for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
      code=$(media_status "$2")
      case "$code" in 502 | '') sleep 2 ;; *) break ;; esac
    done
    assert_eq "$1" "$code" "$3"
  }
  wait_status() { # retries while the new php container boots
    local code='' i
    for i in 1 2 3 4 5 6 7 8 9 10 11 12; do code=$(health_status); [ "$code" = 200 ] && break; sleep 2; done
    printf '%s' "$code"
  }
  docker network create "$net" >/dev/null && start_php
  # The preview seed writes media_asset.public_name. Check the migration in the
  # running image before a missing column obscures the cause behind HTTP failures.
  docker exec "$suffix-php" test -f /var/www/html/backend/migrations/sqlite/core/Version20261222210000.php
  case $? in
    0) ;;
    1) fail "Outdated PHP image $repository/php:$tag lacks the media_asset.public_name migration. Run DOCKER_MODE=prod make build ARGS=php"
       finish ;;
    *) fail "Cannot inspect the PHP image for the public preview migration"
       finish ;;
  esac
  docker run -d -e APP_PUBLIC_BASE_URL=https://localhost --name "$suffix-nginx" --network "$net" \
    -v "$conf:/etc/nginx/conf.d/default.conf:ro" -v "$nginx_dir/ssr-api.inc:/etc/nginx/conf.d/ssr-api.inc:ro" -v "$nginx_dir/ssr-media.inc:/etc/nginx/conf.d/ssr-media.inc:ro" -v "$nginx_dir/limits.inc:/etc/nginx/conf.d/limits.inc:ro" "$repository/nginx:$tag" >/dev/null
  assert_eq 200 "$(wait_status)" '/api/health answers 200 before the recreate'
  old_ip=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "$suffix-php")
  # A placeholder takes the freed address so that the recreated php gets a different one, like after a real recreate.
  docker rm -f "$suffix-php" >/dev/null && docker run -d --name "$suffix-hold" --network "$net" "$repository/nginx:$tag" sleep 600 >/dev/null && start_php
  new_ip=$(docker inspect --format "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "$suffix-php")
  [ "$old_ip" != "$new_ip" ] && pass 'the recreated php container has a new address' || fail 'the recreated php container has a new address' "both $old_ip"
  assert_eq 200 "$(wait_status)" '/api/health answers 200 after php is recreated, without an nginx restart'
  # A seeded, released public preview answers 200 through the listener (SQLite and a WebP inside the recreated php).
  seed="$T_ROOT/bin/tests/fixtures/seed-public-preview.php"
  docker cp "$seed" "$suffix-php:/tmp/seed.php" >/dev/null
  public_preview=$(docker exec -u www-data -e DATABASE_URL=sqlite:////tmp/seed.db "$suffix-php" sh -c 'cd /var/www/html/backend && php bin/console doctrine:migrations:migrate -n >/dev/null 2>&1 && php /tmp/seed.php /tmp/seed.db /var/www/html/backend/var/media' | tail -n 1)
  # The media listener reaches the recreated php too: an unknown preview is answered by the application (404), never by a
  # missing upstream (502); storage guesses and the API never reach php and stay 404 at the edge.
  # Every nginx worker re-resolves on its own (valid=10s), so the first answers can still be 502 for a few seconds.
  unknown_preview=/media/00000000-0000-4000-8000-000000000000/v1-$(printf 'a%.0s' $(seq 64))/160.webp
  media_expect 404 "$unknown_preview" 'the media listener 8082 reaches the recreated php (unknown preview answers 404, not 502)'
  media_expect 200 "$public_preview" 'a seeded released public preview answers 200 through the media listener'
  assert_eq 301 "$(media_status "${public_preview%/*}/8.webp")" 'the same preview without its name redirects through the media listener'
  # The listener has reached php above, so these two are single attempts again.
  assert_eq 404 "$(media_status /private/x/original)" 'a storage path stays 404 on the media listener'
  assert_eq 404 "$(media_status /api/admin/media)" 'the admin media API stays 404 on the media listener'
  cleanup
fi
finish
