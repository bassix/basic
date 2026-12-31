#!/bin/bash
# A missing build asset answers 404 with Cache-Control: no-store, pages keep their redirects, and the admin and API files are
# not caught by the public asset location (issue 1417). The live check runs the real include files and the @asset_missing
# location of default.conf in the pinned nginx image of docker/nginx/Dockerfile with a minimal server around them (static
# mode plus SSR and slow media upstream probes). It is skipped when Docker or the pinned image is missing.
set -u
. "$(dirname "$0")/lib.sh"
nginx_dir="$T_ROOT/docker/nginx"
# The hash class of the ssr asset location (#1441 follow-up): mixed case and - or _ in the 8-character hash, the same match as
# nginx (PCRE). Extracted from the include so the test cannot drift from it.
if command -v perl >/dev/null 2>&1; then
  re=$(sed -n 's/^location ~ "\(.*\)" {$/\1/p' "$nginx_dir/ssr-assets.inc")
  rematch() { RE="$re" perl -e 'exit(($ARGV[0] =~ /$ENV{RE}/) ? 0 : 1)' "$1"; }
  [ -n "$re" ] || fail 'ssr-assets.inc: the asset location regex was not found'
  for p in /main-ABCD1234.js /chunk-2fZg96T5.js /chunk-360pJu0W.js /chunk-B0llck-t.js /chunk-a_b-c_d1.mjs /styles-Q2w3E4r5.css /de/main-ZZZZZZZZ.js /media-AbCdEfGh.woff2; do
    rematch "$p" && pass "asset regex matches $p" || fail "asset regex must match $p"
  done
  for p in /api/main-ABCD1234.js /admin/main-ABCD1234.js /mcr/main-ABCD1234.js /about /de/leistungen/web-design.js /main-ABC.js /main-ABCDEFGHI.js /main.js /main-ABCD1234.png; do
    rematch "$p" && fail "asset regex must not match $p" || pass "asset regex ignores $p"
  done
  built="$T_ROOT/frontend/dist/public/browser"
  if [ -d "$built" ]; then
    while IFS= read -r f; do
      rematch "/${f#"$built"/}" || fail "built asset not matched: ${f#"$built"/}"
    done < <(find "$built" -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.css' -o -name '*.woff' -o -name '*.woff2' \) | grep -E -- '-[A-Za-z0-9_-]{8}\.[a-z0-9]+$')
    pass 'every hashed file of the browser build matches the asset regex'
  fi
fi
image=$(sed -n 's/^FROM \(nginx:[^ ]*\).*/\1/p' "$nginx_dir/Dockerfile" | head -1)
if ! command -v docker >/dev/null 2>&1 || ! docker image inspect "$image" >/dev/null 2>&1; then
  pass "SKIP live nginx check: Docker or $image is not available"
  finish
  exit 0
fi
work="$T_ROOT/.cache/nginx-assets-test.$$"
mkdir -p "$work/conf.d" "$work/web/admin" "$work/web/dist"
trap '[ -n "${KEEP:-}" ] || docker rm -f "nginx-assets-$$" "nginx-ssr-$$" >/dev/null 2>&1; rm -rf "$work" "$T_DIR"' EXIT
cp "$nginx_dir/security-headers.inc" "$nginx_dir/api-headers.inc" "$nginx_dir/public-static.inc" "$nginx_dir/admin-static.inc" "$nginx_dir/admin-index.inc" "$work/conf.d/"
sed -n '/^types {/,/^}/p' "$nginx_dir/default.conf" >"$work/conf.d/manifest-types.inc"
# security-headers.inc reads $referrer_policy: the real map of default.conf (#2137).
sed -n '/^map \$upstream_http_referrer_policy /,/^}/p' "$nginx_dir/default.conf" >"$work/conf.d/referrer-policy.inc"
awk '/^    location @asset_missing \{/,/^    \}/' "$nginx_dir/default.conf" >"$work/conf.d/asset-missing.inc"
# Use the real media block, replacing only PHP dispatch with a slow local upstream. Its limit and headers stay real.
awk '/^    location \^~ \/media\/ \{/,/^    \}/' "$nginx_dir/default.conf" |
  sed 's#try_files /nonexistent /index.php$is_args$args;#proxy_pass http://127.0.0.1:8100;#' >"$work/conf.d/media.inc"
# public-static.inc includes the nonce policy that entrypoint-public-csp.sh writes at start; an empty file stands in for it.
: >"$work/public-csp.inc"
mkdir -p "$work/web/frontend/dist/public/browser/de"
echo 'ok' >"$work/web/frontend/dist/public/browser/main-REAL.js"
mkdir -p "$work/web/frontend/dist/public/browser/assets/brand/favicon"
echo '{}' >"$work/web/frontend/dist/public/browser/assets/brand/favicon/site.webmanifest"
echo 'ok' >"$work/web/frontend/dist/public/browser/main-ABCD1234.js"
head -c 524288 /dev/zero >"$work/web/admin/main-abcdefgh.js"
# Burst probe (#1441): files big enough that the slow server keeps 40 parallel requests open at the same time.
head -c 524288 /dev/zero >"$work/web/frontend/dist/public/browser/big-BURST.js"
head -c 524288 /dev/zero >"$work/web/api-slow.bin"
echo '<html></html>' >"$work/web/admin/index.html"
echo '<svg/>' >"$work/web/admin/logo.svg"
cat >"$work/nginx.conf" <<CONF
pid /tmp/nginx.pid;
events {}
http {
  include /etc/nginx/conf.d/manifest-types.inc;
  include /etc/nginx/conf.d/referrer-policy.inc;
  access_log off;
  map "" \$forwarded_proto { default http; }
  map "" \$forwarded_host { default x; }
  map "" \$forwarded_port { default 80; }
  map "" \$client_addr { default 127.0.0.1; }
  map "" \$media_error_cache { default ""; }
  # The same zones and server-level cap as default.conf and limits.inc.
  limit_conn_zone \$client_addr zone=per_ip:10m;
  limit_conn_zone \$client_addr zone=per_ip_static:10m;
  limit_conn_zone \$client_addr zone=per_ip_media:10m;
  limit_req_zone \$client_addr zone=media_rate:10m rate=100r/s;
  server {
    listen 8100;
    location = /media/tiny.webp { return 200 'x'; }
    location = /media/rendition.webp {
      alias /srv/web/api-slow.bin;
      limit_rate 50k;
      add_header Cache-Control "public, no-cache, must-revalidate";
    }
  }
  server {
    listen 8099;
    root /srv/web;
    limit_conn per_ip 20;
    limit_conn_status 429;
    limit_req_status 429;
    limit_rate 50k;
    include /etc/nginx/conf.d/asset-missing.inc;
    include /etc/nginx/conf.d/media.inc;
    location = /api/slow.bin { alias /srv/web/api-slow.bin; }
    location /api/ { return 200 'api'; }
    include /etc/nginx/conf.d/admin-static.inc;
    include /etc/nginx/conf.d/public-static.inc;
  }
}
CONF
sed -i.bak 's#/var/www/html/frontend/dist/public/browser#/srv/web/frontend/dist/public/browser#' "$work/conf.d/public-static.inc" && rm -f "$work/conf.d/public-static.inc.bak"
sed -i.bak 's#include /etc/nginx/conf.d/admin-index.inc;#return 200;#' "$work/conf.d/admin-static.inc" && rm -f "$work/conf.d/admin-static.inc.bak"
# the file set is mounted under the paths the includes use
if ! docker run -d --name "nginx-assets-$$" --add-host node:127.0.0.1 -p 127.0.0.1::8099 \
  -v "$work/nginx.conf:/etc/nginx/nginx.conf:ro" -v "$work/conf.d:/etc/nginx/conf.d:ro" -v "$work/web:/srv/web:ro" -v "$work/public-csp.inc:/tmp/public-csp.inc:ro" \
  "$image" >"$T_OUT" 2>"$T_ERR"; then
  fail 'the nginx container starts' "$(cat "$T_ERR")"
  finish
  exit 1
fi
port=$(docker port "nginx-assets-$$" 8099/tcp 2>/dev/null | sed -n 's/.*://p' | head -1)
if [ -z "$port" ]; then
  fail 'nginx runs with the real include files' "$(docker logs "nginx-assets-$$" 2>&1 | tail -5)"
  finish
  exit 1
fi
for _ in 1 2 3 4 5 6 7 8 9 10; do /usr/bin/curl -s -o /dev/null "http://127.0.0.1:$port/de" && break; sleep 1; done
head_of() { /usr/bin/curl -s -D - -o /dev/null "http://127.0.0.1:$port$1"; }
status_of() { head_of "$1" | sed -n '1s/[^ ]* \([0-9]*\).*/\1/p'; }
for path in /chunk-MISSING.js /de/chunk-MISSING.js /styles-MISSING.css /fonts/missing.woff2 /missing.svg /main-MISSING.js.map; do
  assert_eq 404 "$(status_of "$path")" "a missing asset $path answers 404"
  case "$(head_of "$path" | tr 'A-Z' 'a-z')" in *'cache-control: no-store'*) pass "$path is no-store" ;; *) fail "$path is no-store" ;; esac
  case "$(head_of "$path" | tr 'A-Z' 'a-z')" in *'location:'*) fail "$path has no redirect" ;; *) pass "$path has no redirect" ;; esac
done
assert_eq 200 "$(status_of /main-REAL.js)" 'an existing asset is served'
manifest_headers=$(head_of /assets/brand/favicon/site.webmanifest | tr 'A-Z' 'a-z')
assert_contains_text "$manifest_headers" 'content-type: application/manifest+json' 'static mode: manifest has its MIME type'
case "$(head_of /main-ABCD1234.js | tr 'A-Z' 'a-z')" in *'cache-control: public, max-age=31536000, immutable'*) pass 'static mode: a hashed bundle is immutable' ;; *) fail 'static mode: a hashed bundle is immutable' ;; esac
case "$(head_of /main-REAL.js | tr 'A-Z' 'a-z')" in *immutable*) fail 'static mode: an unhashed file is not immutable' ;; *'cache-control: no-cache'*) pass 'static mode: an unhashed file revalidates (no-cache)' ;; *) fail 'static mode: an unhashed file revalidates (no-cache)' ;; esac
assert_eq 502 "$(status_of /about)" 'a page still goes to the SSR upstream (no SSR in this test, so a bad gateway, not a 404)'
assert_eq 200 "$(status_of /api/x.svg)" 'an API path with an asset extension is not caught'
assert_eq 200 "$(status_of /admin/logo.svg)" 'an existing admin file is served'
assert_eq 404 "$(status_of /admin/main-zzzzzzzz.js)" 'a missing hashed admin bundle answers 404'
case "$(head_of /admin/main-zzzzzzzz.js | tr 'A-Z' 'a-z')" in *immutable*) fail 'a missing admin bundle is not immutable' ;; *'cache-control: no-store'*) pass 'a missing admin bundle is no-store' ;; *) fail 'a missing admin bundle is no-store' ;; esac
case "$(head_of /admin/main-abcdefgh.js | tr 'A-Z' 'a-z')" in *immutable*) pass 'an existing hashed admin bundle stays immutable' ;; *) fail 'an existing hashed admin bundle stays immutable' ;; esac
# 40 parallel requests from one address: static files from disk are never 429; the same burst on a PHP-bound location (here a stand-in
# under the server's per_ip 20) still is.
burst() { for _ in $(seq 40); do /usr/bin/curl -s -m 3 -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:${2:-$port}$1" & done; wait; }
assert_eq 0 "$(burst /big-BURST.js | grep -c 429)" '40 parallel public asset requests get no 429'
assert_eq 0 "$(burst /admin/main-abcdefgh.js | grep -c 429)" '40 parallel hashed admin bundle requests get no 429'
if [ "$(burst /api/slow.bin | grep -c 429)" -ge 15 ]; then pass '40 parallel requests on a PHP-bound path still hit per_ip 20 (429)'; else fail '40 parallel requests on a PHP-bound path still hit per_ip 20 (429)'; fi
# A slow 512k upstream keeps rendition requests overlapping, under the real /media/ location's separate budget.
media_codes=$(burst /media/rendition.webp)
assert_eq 0 "$(printf '%s\n' "$media_codes" | grep -c '^429$')" '40 parallel renditions get no 429'
assert_eq 40 "$(printf '%s\n' "$media_codes" | grep -c '^200$')" 'all 40 renditions reach the slow upstream'
media_headers=$(/usr/bin/curl -sI "http://127.0.0.1:$port/media/rendition.webp" | tr 'A-Z' 'a-z')
case "$media_headers" in *immutable*) fail 'renditions are never immutable' ;; *'cache-control: public, no-cache, must-revalidate'*) pass 'renditions keep the upstream revalidation policy without immutable' ;; *) fail 'renditions keep the upstream revalidation policy' ;; esac
# A sustained flood above the pace (100/s, burst 256) is answered 429 instead of growing the queue; the 40-request burst above is not.
flood=$(/usr/bin/curl -s -Z --parallel-max 300 -m 20 -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$port/media/tiny.webp?[1-1500]")
if [ "$(printf '%s\n' "$flood" | grep -c '^429$')" -ge 50 ]; then pass 'a sustained flood of 1500 renditions above the pace gets 429'; else fail 'a sustained flood of 1500 renditions above the pace gets 429' "$(printf '%s\n' "$flood" | sort | uniq -c | tr '\n' ' ')"; fi
# The high-cap route never reaches the SSR render (#1441): the node stub marks every request it gets with NODE. In ssr mode the
# hashed assets come from disk; a miss, another method and an encoded path are answered by nginx, and a real file is served.
post_codes() { for _ in $(seq 40); do /usr/bin/curl -s -m 3 -X "$3" -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$1$2" & done; wait; }
assert_eq 40 "$(post_codes "$port" /main-REAL.js POST | grep -cE '^(403|405)$')" '40 POSTs to a static asset path are refused (403 or 405)'
ssr="$work/ssr"
mkdir -p "$ssr/conf.d" "$ssr/web/frontend/dist/public/browser/fonts/brand/x"
echo 'real asset' >"$ssr/web/frontend/dist/public/browser/main-ABCDEFGH.js"
head -c 524288 /dev/zero >"$ssr/web/frontend/dist/public/browser/fonts/brand/x/Font.woff2"
cp "$nginx_dir/security-headers.inc" "$nginx_dir/public-ssr.inc" "$nginx_dir/ssr-assets.inc" "$nginx_dir/ssr-upgrade.inc" "$ssr/conf.d/"
cp "$work/conf.d/manifest-types.inc" "$work/conf.d/referrer-policy.inc" "$ssr/conf.d/"
mkdir -p "$ssr/web/frontend/dist/public/browser/assets/brand/favicon"
echo '{}' >"$ssr/web/frontend/dist/public/browser/assets/brand/favicon/site.webmanifest"
awk '/^    location @asset_missing \{/,/^    \}/' "$nginx_dir/default.conf" >"$ssr/conf.d/asset-missing.inc"
sed -i.bak 's#/var/www/html/frontend/dist/public/browser#/srv/web/frontend/dist/public/browser#' "$ssr/conf.d/ssr-assets.inc" && rm -f "$ssr/conf.d/ssr-assets.inc.bak"
cat >"$ssr/nginx.conf" <<CONF
pid /tmp/nginx.pid;
events {}
http {
  include /etc/nginx/conf.d/manifest-types.inc;
  include /etc/nginx/conf.d/referrer-policy.inc;
  access_log off;
  map "" \$forwarded_proto { default http; }
  map "" \$forwarded_host { default x; }
  map "" \$forwarded_port { default 80; }
  map "" \$client_addr { default 127.0.0.1; }
  limit_conn_zone \$client_addr zone=per_ip:10m;
  limit_conn_zone \$client_addr zone=per_ip_static:10m;
  server { listen 4000; location / { return 200 'NODE'; } }
  server {
    listen 8099;
    limit_conn per_ip 20;
    limit_conn_status 429;
    limit_rate 50k;
    include /etc/nginx/conf.d/asset-missing.inc;
    include /etc/nginx/conf.d/public-ssr.inc;
  }
}
CONF
if docker run -d --name "nginx-ssr-$$" --add-host node:127.0.0.1 -p 127.0.0.1::8099 -v "$ssr/nginx.conf:/etc/nginx/nginx.conf:ro" -v "$ssr/conf.d:/etc/nginx/conf.d:ro" -v "$ssr/web:/srv/web:ro" "$image" >"$T_OUT" 2>"$T_ERR"; then
  sport=$(docker port "nginx-ssr-$$" 8099/tcp 2>/dev/null | sed -n 's/.*://p' | head -1)
  for _ in 1 2 3 4 5 6 7 8 9 10; do /usr/bin/curl -s -o /dev/null "http://127.0.0.1:$sport/en" && break; sleep 1; done
  body_of() { /usr/bin/curl -s "http://127.0.0.1:$sport$1"; }
  code_of() { /usr/bin/curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$sport$1"; }
  assert_eq 200 "$(code_of /main-ABCDEFGH.js)" 'in ssr mode a real hashed asset is served'
  manifest_headers=$(/usr/bin/curl -sI "http://127.0.0.1:$sport/assets/brand/favicon/site.webmanifest" | tr 'A-Z' 'a-z')
  assert_contains_text "$manifest_headers" 'content-type: application/manifest+json' 'SSR mode: manifest has its MIME type'
  case "$(/usr/bin/curl -sI "http://127.0.0.1:$sport/fonts/brand/x/Font.woff2" | tr 'A-Z' 'a-z')" in *'cache-control: no-cache'*'x-content-type-options: nosniff'* | *'x-content-type-options: nosniff'*'cache-control: no-cache'*) pass 'an unhashed file in ssr mode revalidates (no-cache) and keeps the security headers' ;; *) fail 'an unhashed file in ssr mode revalidates (no-cache) and keeps the security headers' ;; esac
  assert_eq 'real asset' "$(body_of /main-ABCDEFGH.js)" 'in ssr mode a real hashed asset comes from disk, not from node'
  assert_eq 'NODE' "$(body_of /en/about)" 'in ssr mode a page still reaches node'
  font_codes=$(burst /fonts/brand/x/Font.woff2 "$sport")
  assert_eq 0 "$(printf '%s\n' "$font_codes" | grep -c '^429$')" 'in ssr mode 40 parallel unhashed font requests get no 429'
  assert_eq 40 "$(printf '%s\n' "$font_codes" | grep -c '^200$')" 'in ssr mode all 40 unhashed font requests are served'
  assert_eq 40 "$(post_codes "$sport" /fonts/brand/x/Font.woff2 POST | grep -cE '^(403|405)$')" 'in ssr mode POST to an existing unhashed font is refused'
  for path in /fonts/missing.woff2 /missing.svg /main-ZZZZZZZZ.js /en/missing-ABCDEFGH.js '/en/missing-ABCDEFGH%2Ejs' '/en/missing-ABCDEFGH%2ejs' '/en/%6dissing-ABCDEFGH.js'; do
    assert_eq 404 "$(code_of "$path")" "in ssr mode the missing or encoded asset path $path is a 404 of nginx"
    case "$(body_of "$path")" in *NODE*) fail "$path never reaches the SSR stub" ;; *) pass "$path never reaches the SSR stub" ;; esac
  done
  for method in POST DELETE PUT PATCH; do
    assert_eq 40 "$(post_codes "$sport" /en/x-ABCDEFGH.js "$method" | grep -cE '^(403|405)$')" "in ssr mode 40 $method requests to an asset path are refused"
    assert_eq 0 "$(for _ in 1 2 3; do /usr/bin/curl -s -X "$method" "http://127.0.0.1:$sport/en/x-ABCDEFGH%2Ejs"; done | grep -c NODE)" "in ssr mode $method to an encoded asset path never reaches the SSR stub"
  done
  docker rm -f "nginx-ssr-$$" >/dev/null 2>&1
else
  fail 'the ssr mode probe container starts' "$(cat "$T_ERR")"
fi
# The baseline of the rendering server's answers on the full real configuration (#2137): default.conf and every include in both public
# modes, with a stub upstream that behaves like the SSR server (CSP on pages; no-store, no-referrer and noindex on token pages; a redirect,
# a 404, a weaker and a doubled Referrer-Policy). Exact values, so a missing or a doubled header fails.
for mode in ssr static; do
  live="$work/live-$mode"
  mkdir -p "$live/conf.d" "$live/web/frontend/dist/public/browser/en" "$live/web/backend/public/admin"
  cp "$nginx_dir/default.conf" "$nginx_dir"/*.inc "$live/conf.d/"
  cp "$nginx_dir/public-$mode.inc" "$live/conf.d/public-mode.inc"
  cp "$nginx_dir/admin-static.inc" "$live/conf.d/admin-mode.inc"
  cp "$nginx_dir/mcr-off.inc" "$live/conf.d/mcr-mode.inc"
  # Outside a Compose network no DNS answers for the php service: name an address where nobody listens, so PHP is a quick 502.
  sed -i.bak 's/php_upstream php:9000;/php_upstream 127.0.0.1:9000;/' "$live/conf.d/default.conf" && rm -f "$live/conf.d/default.conf.bak"
  cat >"$live/conf.d/stub.conf" <<'STUB'
server {
  listen 4000;
  access_log off; # Exclude the mock upstream's own access records.
  location ~ "^/[a-z][a-z]/(newsletter|account|compte|my-account|mon-compte)/" { add_header Cache-Control "private, no-store"; add_header Referrer-Policy "no-referrer"; add_header X-Robots-Tag "noindex"; add_header Content-Security-Policy "default-src 'self'"; return 200 'TOKEN'; }
  location = /en/port { return 200 "$http_x_forwarded_port"; }
  location = /en/dead { return 444; }
  location = /old { return 301 /en/new; }
  location = /en/missing { add_header Content-Security-Policy "default-src 'self'"; return 404 'NF'; }
  location = /en/weak { add_header Referrer-Policy "unsafe-url"; return 200 'WEAK'; }
  location = /en/double { add_header Referrer-Policy "no-referrer"; add_header Referrer-Policy "same-origin"; return 200 'DBL'; }
  location / { add_header Content-Security-Policy "default-src 'self'"; return 200 'NODE'; }
}
STUB
  echo '<html>admin</html>' >"$live/web/backend/public/admin/index.html"
  # Exercise the entrypoint on the same configuration as the real rendering and token routes.
  if ! docker run -d -e APP_PUBLIC_BASE_URL=https://example.test:10210 \
    -v "$nginx_dir/entrypoint-http-redirect.sh:/listener.sh:ro" -p 127.0.0.1::8088 -p 127.0.0.1::8080 --name "nginx-live-$mode-$$" --add-host node:127.0.0.1 --add-host php:127.0.0.1 -p 127.0.0.1::80 \
    -v "$live/conf.d:/etc/nginx/conf.d:ro" -v "$live/web:/var/www/html:ro" --entrypoint sh "$image" -c \
    "sh /listener.sh && printf 'geo \$trusted_edge { default 0; 192.0.2.1 1; }\n' > /tmp/edge-trust.inc; : > /tmp/public-csp.inc; : > /tmp/admin-csp.inc; sed -i -e '/^user /d' -e 's|^pid .*|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf; exec nginx -g 'daemon off;'" >"$T_OUT" 2>"$T_ERR"; then
    fail "the full configuration starts in the $mode public mode" "$(cat "$T_ERR")"
    continue
  fi
  lport=$(docker port "nginx-live-$mode-$$" 80/tcp 2>/dev/null | sed -n 's/.*://p' | head -1)
  for _ in 1 2 3 4 5 6 7 8 9 10; do /usr/bin/curl -s -o /dev/null "http://127.0.0.1:$lport/old" && break; sleep 1; done
  # The security headers one answer carries, as one sorted line (X-Request-Id and the page's own CSP, cache and robots headers are not part of it).
  security_of() { /usr/bin/curl -s -m 5 -D - -o /dev/null "http://127.0.0.1:$lport$1" | tr -d '\r' | grep -iE '^(x-content-type-options|referrer-policy|permissions-policy|x-frame-options|cross-origin-opener-policy):' | tr 'A-Z' 'a-z' | sort | tr '\n' '|'; }
  baseline='cross-origin-opener-policy: same-origin|permissions-policy: camera=(), microphone=(), geolocation=()|referrer-policy: strict-origin-when-cross-origin|x-content-type-options: nosniff|x-frame-options: deny|'
  strict=${baseline/strict-origin-when-cross-origin/no-referrer}
  for path in / /en/about /old /en/missing /en/weak; do
    assert_eq "$baseline" "$(security_of "$path")" "$mode mode: $path carries the baseline once"
  done
  for path in /en/newsletter/unsubscribe/tok /en/newsletter/confirm/tok /en/account/reset-password /en/compte/reinitialiser-mot-de-passe /en/my-account/reset-password /en/mon-compte/reinitialiser-mot-de-passe /en/double; do
    case "$path" in /en/double) expected=$baseline ;; *) expected=$strict ;; esac
    assert_eq "$expected" "$(security_of "$path")" "$mode mode: $path carries the baseline once with its stricter or default Referrer-Policy"
  done
  token_head=$(/usr/bin/curl -s -D - -o /dev/null "http://127.0.0.1:$lport/en/newsletter/confirm/tok" | tr 'A-Z' 'a-z')
  assert_eq 11 "$(printf '%s\n' "$token_head" | grep -c '^cache-control: private, no-store')$(printf '%s\n' "$token_head" | grep -c '^x-robots-tag: noindex')" 'a token page keeps its no-store and noindex headers once'
  # An upstream that closes the connection is answered 502 by nginx itself: no upstream header, the same baseline.
  assert_eq 502 "$(/usr/bin/curl -s -m 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$lport/en/dead")" "$mode mode: a dead upstream answers 502"
  assert_eq "$baseline" "$(security_of /en/dead)" "$mode mode: the 502 answer of nginx carries the baseline once"
  container="nginx-live-$mode-$$"
  public_port=$(docker port "$container" 8088/tcp | head -1 | sed 's/.*://')
  tls_port=$(docker port "$container" 8080/tcp | head -1 | sed 's/.*://')
  for port in "$lport" "$tls_port"; do
    assert_eq 200 "$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/nginx-health")" 'internal and TLS listeners still serve health'
  done
  count=0
  for path in '//evil.test/x?q=https://evil.test' /api/health /en/newsletter/{confirm,unsubscribe,preferences}/canary \
    /en/%6eewsletter/{confirm,unsubscribe,preferences}/canary /en/newsletter/confirm%2Fcanary \
    /en/account/reset-password/canary /en/account/%72eset-password/canary /en/my-account/reset-password/canary /en/my-account/%72eset-password/canary /admin/invitation/canary \
    /admin/%69nvitation/canary '/en?token=query-canary'; do
    for method in GET POST; do
      count=$((count + 1))
      body=()
      [ "$method" != POST ] || body=(--data 'sample=1')
      headers=$(/usr/bin/curl -s ${body[@]+"${body[@]}"} --path-as-is -D - -o /dev/null -X "$method" -H 'Host: forged.test' \
        -H 'X-Forwarded-Host: forged.test' -H 'X-Forwarded-Port: 1234' -H 'X-Forwarded-Proto: https' \
        -H 'X-Forwarded-For: 192.0.2.1' "http://127.0.0.1:$public_port$path" | tr -d '\r')
      assert_eq 308 "$(echo "$headers" | awk 'NR==1 {print $2}')" "$method $path redirects"
      assert_eq "https://example.test:10210$path" "$(echo "$headers" | sed -n 's/^Location: //p')" 'only the configured destination, unchanged URI'
      assert_eq "$strict" "$(echo "$headers" | tr 'A-Z' 'a-z' | grep -E '^(x-content-type-options|referrer-policy|permissions-policy|x-frame-options|cross-origin-opener-policy):' | sort | tr '\n' '|')" 'strict baseline exactly once'
      assert_eq 1 "$(echo "$headers" | grep -ic '^X-Request-Id: .')" 'one request ID'
      assert_eq 'Cache-Control: no-store' "$(echo "$headers" | grep -i '^Cache-Control:')" 'redirect is never cached'
    done
  done
  # Who answers an address that nginx may give to somebody other than the rendering server, in every spelling, and how often nginx itself
  # redirects (#3036). NODE is the rendering server, 502 is PHP, which does not run here. The rendering server then needs one
  # step for its spellings (ssr-smoke.test.mjs); PHP gets the address as it was sent, so only the plain one of a document goes there.
  answer_of() { # <method> <path>: the redirects of nginx and who answers in the end
    local method=$1 path=$2 steps=0 head code
    while :; do
      head=$(/usr/bin/curl -s -m 5 --path-as-is -X "$method" -D - "http://127.0.0.1:$lport$path" | tr -d '\r')
      code=$(printf '%s\n' "$head" | sed -n '1s/[^ ]* \([0-9]*\).*/\1/p')
      case "$code" in 30?) steps=$((steps + 1)) path=$(printf '%s\n' "$head" | sed -n 's/^Location: //p'); path=${path#http://127.0.0.1:"$lport"}; [ "$steps" -lt 5 ] || break ;; *) break ;; esac
    done
    case "$code/$head" in 502/*) code=PHP ;; */*NODE* | */*TOKEN*) code=NODE ;; esac
    printf '%s %s' "$steps" "$code"
  }
  while read -r method path plain other; do
    last=${path##*/} before=${path%/*}
    [ "$last" = '' ] || escaped="$before/%$(printf '%x' "'${last%"${last#?}"}")${last#?}"
    for sent in "$path" "$path/" "$(printf '%s' "$path" | sed 's#/#//#g')" "$path/index.html" "/.$path" "$escaped"; do
      if [ "$sent" = "$path" ]; then expected=$plain; else expected=$other; fi
      found=$(answer_of "$method" "$sent")
      # one limit of many quick requests is no redirect
      assert_eq "${expected/-/ }" "$found" "$mode mode: $method $sent is answered by the right side with no more than one redirect of nginx"
      sleep 0.2
    done
  done <<'TABLE'
GET /contact 0-NODE 0-NODE
GET /contact/thanks 0-NODE 0-NODE
GET /newsletter/unsubscribe/tok 0-NODE 0-NODE
GET /de/blog/feed.xml 0-NODE 0-NODE
GET /sitemap.xml 0-PHP 0-NODE
GET /robots.txt 0-PHP 0-NODE
GET /api/site 0-PHP 0-PHP
GET /media/some/file 0-PHP 0-PHP
GET /admin/login 0-200 0-200
TABLE
  assert_eq '1 200' "$(answer_of GET /admin)" "$mode mode: /admin leads to the administration in one step"
  assert_eq '1 200' "$(answer_of GET //admin)" "$mode mode: //admin leads to the administration in one step"
  for sent in /contact /newsletter/unsubscribe/tok; do
    assert_eq '0 PHP' "$(answer_of POST "$sent")" "$mode mode: a POST to $sent still reaches PHP"
  done
  # Every spelling of a page behind a mailed link, with and without a language, on the listener that serves pages (#3036).
  for page in newsletter/confirm/canary 'account/reset-password?token=canary' 'konto/passwort-zuruecksetzen?token=canary'; do
    path=${page%%\?*} query=${page#"$path"}
    for sent in "/en/$path" "/en/$path/" "/en/$path/index.html" "/$path/index.html" "//en//$path" "/en/./$path" "/en/%6eewsletter/confirm/canary/index.html" "/en/newsletter/confirm/canary/more"; do
      /usr/bin/curl -s --path-as-is -o /dev/null "http://127.0.0.1:$lport$sent$query"
    done
  done
  docker logs "$container" >"$T_DIR/access" 2>&1
  assert_eq "$count" "$(grep -c ' redirected 308 ' "$T_DIR/access")" 'all redirects logged without paths'
  assert_contains "$T_DIR/access" '- GET /en/dead 502 ' 'the failed request still has an access record'
  # Only the mock rendering service can occupy this diagnostic field.
  run grep -E -- '- GET /en/dead 502 [0-9]+ upstream_status=502 upstream_addr=127\.0\.0\.1:4000 request_time=[0-9]+\.[0-9]+$' "$T_DIR/access"
  assert_rc 0 'the failed request identifies the mock upstream, its status and elapsed time'
  if grep -E ' (GET|POST) |client: ' "$T_DIR/access" | sed -E 's/ upstream_addr=127\.0\.0\.1:(4000|9000) / /' | grep -Eq '([0-9]{1,3}\.){3}[0-9]{1,3}|client: |::1'; then
    fail 'nginx logged a peer on a normal request, redirect or upstream failure'
  else
    pass 'nginx omits the connection peer on every listener'
  fi
  assert_not_contains "$T_DIR/access" canary 'literal and encoded tokens never reach logs'
  # Re-render in serving mode, including the portless Host of a site published on port 80.
  run docker exec -e NGINX_HTTP_REDIRECT=off "$container" sh -ec 'sh /listener.sh && nginx -s reload'
  assert_rc 0 'off configuration reloads'
  for _ in 1 2 3 4 5; do
    code=$(/usr/bin/curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$public_port/nginx-health")
    [ "$code" = 200 ] && break
    sleep 1
  done
  assert_eq 200 "$code" 'published HTTP serves health with redirect disabled'
  if [ "$mode" = ssr ]; then
    forwarded() { /usr/bin/curl -s -H "Host: $2" "http://127.0.0.1:$1/en/port"; }
    assert_eq 80 "$(forwarded "$public_port" localhost)" 'portless published Host means HTTP port 80'
    assert_eq 10200 "$(forwarded "$public_port" localhost:10200)" 'explicit published port reaches SSR'
    assert_eq 80 "$(forwarded "$lport" localhost)" 'internal HTTP keeps port 80'
    assert_eq 8080 "$(forwarded "$tls_port" localhost)" 'proxy port is unaffected'
  fi
  docker rm -f "nginx-live-$mode-$$" >/dev/null 2>&1
done
# The real configuration (default.conf and every include) starts in both public modes: nginx -t in the pinned image (#1441).
for mode in ssr static; do
  conf="$work/full-$mode"
  mkdir -p "$conf"
  cp "$nginx_dir/default.conf" "$nginx_dir"/*.inc "$conf/"
  cp "$nginx_dir/public-$mode.inc" "$conf/public-mode.inc"
  cp "$nginx_dir/admin-static.inc" "$conf/admin-mode.inc"
  cp "$nginx_dir/mcr-off.inc" "$conf/mcr-mode.inc"
  if docker run --rm -e NGINX_HTTP_REDIRECT=off -v "$nginx_dir/entrypoint-http-redirect.sh:/listener.sh:ro" \
    --add-host node:127.0.0.1 --add-host php:127.0.0.1 -v "$conf:/etc/nginx/conf.d:ro" --entrypoint sh "$image" -c \
    "sh /listener.sh && printf 'geo \$trusted_edge { default 0; 192.0.2.1 1; }\n' > /tmp/edge-trust.inc; : > /tmp/public-csp.inc; : > /tmp/admin-csp.inc; sed -i -e '/^user /d' -e 's|^pid .*|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf; nginx -t" >"$T_OUT" 2>&1; then
    pass "nginx -t accepts the real configuration in the $mode public mode"
  else
    fail "nginx -t accepts the real configuration in the $mode public mode" "$(tail -5 "$T_OUT")"
  fi
done
finish
