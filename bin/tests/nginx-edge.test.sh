#!/bin/bash
# Static guards for the nginx edge (#111, #190): no query string in logs, edge limits for the public routes and a
# per-visitor client address behind Caddy. No daemon required.
set -u
. "$(dirname "$0")/lib.sh"
conf="$T_ROOT/docker/nginx/default.conf"
limits="$T_ROOT/docker/nginx/limits.inc"
# Exact discovery names do not widen production regex exceptions for dot paths.
for document in sitemap.xml robots.txt; do
  awk -v opening="    location = /$document {" '$0 == opening {copy=1} copy {print} copy && /^    }$/ {exit}' "$conf" >"$T_DIR/discovery.inc"
  assert_contains "$T_DIR/discovery.inc" 'rewrite ^ /index.php last;' "root $document reaches Symfony before language routing"
done
assert_contains "$conf" 'location ^~ /media/ {' 'media prefix cannot reach a PHP or document regex location'
run grep -E 'alias .*media/(public|protected)|Cache-Control.*immutable' "$conf"
assert_rc 1 'no media alias or immutable policy bypasses current authorization'
assert_contains "$conf" 'try_files /nonexistent /index.php$is_args$args;' 'media requests reach the authenticated resolver'
assert_contains "$conf" 'add_header Cache-Control $media_error_cache always;' 'upstream media failures receive a private no-store policy'
assert_contains "$conf" 'location ^~ /_media/ {' 'legacy internal paths deny without storage access'
assert_contains "$conf" 'add_header Cache-Control "private, no-store" always;' 'legacy internal errors cannot be cached'
assert_contains "$T_ROOT/docker/nginx/security-headers.inc" 'add_header X-Content-Type-Options "nosniff" always;' 'media includes nosniff'
# Every location that proxies the rendering server sets the baseline and hides the upstream's own copy, so each header arrives once and
# the stricter Referrer-Policy of a token page wins through the map (#2137).
assert_contains "$conf" 'map $upstream_http_referrer_policy $referrer_policy {' 'the Referrer-Policy is the upstream value or the default of the baseline'
assert_contains "$T_ROOT/docker/nginx/security-headers.inc" 'add_header Referrer-Policy $referrer_policy always;' 'the baseline sets Referrer-Policy from the map'
# Generic rule: every location block that proxies the rendering server has the include and the three hides. vite-deps-dev.inc is the one
# exception (the development overlay's Vite dependency files, never HTML; no other deliberate exception exists: the admin and MCR
# locations proxy other upstreams).
for f in "$T_ROOT/docker/nginx"/*.inc "$conf"; do
  [ "$(basename "$f")" = vite-deps-dev.inc ] && continue
  awk -v file="$(basename "$f")" '
    /^[[:space:]]*(location|@)[^#]*\{[[:space:]]*$/ && !depth { name = $0; depth = 1; body = ""; next }
    depth { body = body $0 "\n"; depth += gsub(/\{/, "{") - gsub(/\}/, "}")
      if (depth <= 0) { depth = 0
        if (body ~ /proxy_pass http:\/\/node:4000;/) {
          ok = body ~ /include \/etc\/nginx\/conf.d\/security-headers.inc;/ && body ~ /proxy_hide_header Referrer-Policy;/ && body ~ /proxy_hide_header X-Content-Type-Options;/ && body ~ /proxy_hide_header Permissions-Policy;/
          gsub(/^[[:space:]]+|[[:space:]]+\{$/, "", name); print (ok ? "ok " : "BAD ") file ": " substr(name, 1, 60) } } }' "$f"
done >"$T_DIR/node-locations.txt"
assert_eq 0 "$(grep -c '^BAD' "$T_DIR/node-locations.txt")" "every location that proxies the rendering server has the baseline include and hides the upstream copies ($(grep -c '^ok' "$T_DIR/node-locations.txt") found)"
assert_eq 6 "$(grep -c '^ok' "$T_DIR/node-locations.txt")" 'six locations proxy the rendering server outside the development exception (the token pages, the two for page addresses of PHP locations, the home page, the catch-all and the SSR fallback)'
# Access log format: the query string must never be part of it.
format=$(awk '/^log_format /,/;$/' "$conf")
case "$format" in *'log_format safe'*) pass 'the access log has the format "safe"' ;; *) fail 'the access log has the format "safe"' ;; esac
for var in '$request' '$request_uri' '$args' '$query_string' '$is_args'; do
  case "$format" in *"$var"[!a-z_]* | *"$var") fail "access log format does not contain $var" ;; *) pass "access log format does not contain $var" ;; esac
done
assert_contains "$conf" 'access_log /dev/stdout safe;' 'the server uses the query-free access log'
# The public listener forwards all /api paths, including the empty v4 home path, to Symfony.
public_api=$(awk '/^    location \/api \{/,/^    }/' "$conf")
assert_contains_text "$public_api" 'try_files $uri /index.php$is_args$args;' 'public API routing includes /api/pages/en/ without requiring a nonempty page path'
# The contact reveal is removed (#226, R-95-03): no location and no edge zone of its own remain.
run grep -n '/api/operator/contact' "$conf"
assert_rc 1 'default.conf has no location for the removed contact reveal'
run grep -n 'zone=contact' "$conf" "$limits"
assert_rc 1 'no edge zone of the removed contact reveal is declared or applied'
# Usage telemetry (plan 34): its own small body limit and edge zone, before PHP.
telemetry=$(awk '/^    location = \/api\/telemetry \{/,/^    \}/' "$conf")
case "$telemetry" in *'client_max_body_size 8k;'*) pass 'the telemetry location caps the body at 8k' ;; *) fail 'the telemetry location caps the body at 8k' ;; esac
case "$telemetry" in *'limit_req zone=telemetry burst=30 nodelay;'*) pass 'the telemetry location has an edge rate limit' ;; *) fail 'the telemetry location has an edge rate limit' ;; esac
assert_contains "$limits" 'limit_req_zone $client_addr zone=telemetry:10m rate=120r/m;' 'the telemetry zone keys on the resolved client address'
# Client address: forwarded only on the unpublished listener, used for PHP, Node and the edge zones.
assert_contains "$conf" 'map "$server_port:$trusted_edge:$http_x_forwarded_for" $client_addr {' 'the client address map requires the trusted edge peer'
tmpl="$T_ROOT/docker/nginx/edge-trust.inc.template"
assert_contains "$conf" 'include /tmp/edge-trust.inc;' 'the trust block is included from the rendered file'
run grep -E '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+ 1;' "$conf"
assert_rc 1 'default.conf has no hard-coded trusted address'
assert_contains "$tmpl" 'geo $trusted_edge {' 'the trusted edge geo template exists'
assert_contains "$tmpl" '    default 0;' 'every other peer is untrusted'
assert_contains "$tmpl" '${EDGE_CADDY_ADDR} 1;' 'the template trusts exactly the variable, nothing else'
assert_contains "$T_ROOT/docker/nginx/Dockerfile" 'ENV EDGE_CADDY_ADDR=192.0.2.1' 'the image default trusts only a documentation address'
assert_contains "$T_ROOT/docker/nginx/Dockerfile" 'NGINX_ENVSUBST_OUTPUT_DIR=/tmp' 'the template is rendered into the writable tmpfs'
# Rendering by hand (envsubst needs the gettext package, sed is enough for one variable).
sed 's/\${EDGE_CADDY_ADDR}/172.30.251.2/' "$tmpl" > "$T_DIR/rendered.inc"
assert_contains "$T_DIR/rendered.inc" '    172.30.251.2 1;' 'the rendered block trusts the configured address'
assert_contains "$T_ROOT/docker-compose.caddy.yml" 'ipv4_address: ${EDGE_CADDY_ADDR:-172.30.250.2}' 'Caddy has the trusted address on the edge network'
assert_contains "$T_ROOT/docker-compose.nginx.yml" 'EDGE_CADDY_ADDR: ${EDGE_CADDY_ADDR:-172.30.250.2}' 'nginx renders its trust from the same variable'
assert_contains "$T_ROOT/docker-compose.yaml" '- subnet: ${EDGE_SUBNET:-172.30.250.0/29}' 'the edge subnet is configurable'
assert_contains "$conf" 'default $remote_addr;' 'the client address falls back to the connection address'
run grep -c '"~^8080:1:(?<forwarded_addr>' "$conf"
assert_eq 2 "$(cat "$T_OUT")" 'the forwarded address is accepted only on the listener 8080, as one IPv4 or IPv6 address'
assert_contains "$T_ROOT/docker/nginx/fastcgi-php.inc" 'fastcgi_param HTTP_X_FORWARDED_FOR $client_addr;' 'PHP receives the resolved client address'
run bash -c 'grep -h "X-Forwarded-For" "$1"/docker/nginx/*.inc | grep -v "\$client_addr"' _ "$T_ROOT"
assert_rc 1 'every proxied location sends the resolved client address'
run bash -c 'grep -h "^limit_.*_zone" "$1" | grep -vF -e "\$client_addr " -e "\$upload_limit_key "' _ "$limits"
assert_rc 1 'every edge zone uses the resolved client address or the method-filtered upload key'
# WebSocket upgrade (#59): only the development variant forwards Upgrade/Connection to the SSR upstream (Angular hot reload);
# the production variant clears both headers explicitly (an empty include would leave nginx's default "Connection: close").
nginx_dir="$T_ROOT/docker/nginx"
assert_contains "$nginx_dir/public-ssr.inc" 'include /etc/nginx/conf.d/ssr-upgrade.inc;' 'the SSR location takes its upgrade headers from the selectable include'
run bash -c 'grep -hv "^[[:space:]]*#" "$@" | grep -E "Upgrade|Connection|connection_upgrade"' _ "$nginx_dir/public-ssr.inc" "$nginx_dir/public-static.inc"
assert_rc 1 'neither the shared SSR location nor the static variant sets Upgrade or Connection itself'
assert_contains "$nginx_dir/ssr-upgrade.inc" 'proxy_set_header Upgrade "";' 'the production include clears Upgrade'
assert_contains "$nginx_dir/ssr-upgrade.inc" 'proxy_set_header Connection "";' 'the production include clears Connection'
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "http_upgrade|connection_upgrade"' _ "$nginx_dir/ssr-upgrade.inc"
assert_rc 1 'the production include forwards nothing from the client'
assert_contains "$nginx_dir/ssr-upgrade-dev.inc" 'proxy_set_header Upgrade $http_upgrade;' 'the development include forwards Upgrade'
assert_contains "$nginx_dir/ssr-upgrade-dev.inc" 'proxy_set_header Connection $connection_upgrade;' 'the development include forwards Connection'
assert_eq 'admin-dev.inc ssr-upgrade-dev.inc' "$(cd "$nginx_dir" && for f in *.inc; do grep -v '^[[:space:]]*#' "$f" | grep -q 'http_upgrade' && printf '%s ' "$f"; done | sed 's/ $//')" 'only the two development includes forward the client Upgrade (the control-room template is rendered at start)'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'source: ./docker/nginx/ssr-upgrade-dev.inc' 'the development overlay mounts the upgrade variant'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'target: /etc/nginx/conf.d/ssr-upgrade.inc' 'the upgrade variant replaces the production include'
mcr_template="$nginx_dir/mcr-dev.inc.template"
mcr_location_block() { awk -v loc="$2" '$0 == "location " loc " {" { p = 1 } p { print } p && /^\}/ { exit }' "$1"; }
mcr_static=$(mcr_location_block "$mcr_template" "/mcr/")
mcr_api=$(mcr_location_block "$mcr_template" "/mcr/api/")
printf '%s\n' "$mcr_api" > "$T_DIR/mcr-api.inc"
assert_contains "$T_DIR/mcr-api.inc" 'proxy_pass http://${EDGE_MCR_UPSTREAM}/api/;' 'the extracted MCR API block contains its real upstream before checking inherited limits'
assert_eq 2 "$(grep -Fc 'set $mcr_proxy_host $http_host;' "$mcr_template")" 'both control-room locations retain the raw hostname for the Node allowlist'
assert_eq 2 "$(grep -Fc 'proxy_set_header Host "$mcr_proxy_host:${EDGE_MCR_PORT}";' "$mcr_template")" 'both control-room locations forward the page hostname with the configured backend port'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'EDGE_MCR_PORT: ${MCR_PORT:-10290}' 'the rendered control-room Host uses the same backend port as its upstream'
assert_contains "$T_DIR/mcr-api.inc" 'set $mcr_origin "";' 'unmatched mutation origins are absent and fail the Node guard'
assert_eq 1 "$(printf '%s\n' "$mcr_static" | grep -c '^[[:space:]]*limit_conn per_ip_dev 1000;$')" 'the MCR static location overrides the server limit with one isolated development connection budget'
assert_eq 0 "$(printf '%s\n' "$mcr_static" | grep -c '^[[:space:]]*limit_conn per_ip 20;$')" 'the MCR static location does not consume the API connection budget'
assert_eq 0 "$(printf '%s\n' "$mcr_api" | grep -c '^[[:space:]]*limit_conn[[:space:]]')" 'the MCR API adds no location-level connection limit and inherits per_ip 20'
assert_contains "$mcr_template" 'proxy_pass http://${EDGE_MCR_UPSTREAM}/;' 'the classic UI strips the mcr prefix before the Node static jail'
assert_contains "$mcr_template" 'proxy_pass http://${EDGE_MCR_UPSTREAM}/api/;' 'the API keeps its separate prefix and origin checks'
run grep -E 'node:4202|@fs|vite/deps' "$mcr_template"
assert_rc 1 'MCR has no Angular upstream or dependency-cache exception'
assert_contains "$mcr_template" 'set $mcr_expected_origin "$forwarded_proto://$http_host";' 'the control-room route translates only the exact origin of the request'
assert_contains "$mcr_template" 'if ($http_origin = $mcr_expected_origin) {' 'the origin comparison is exact, not a pattern'
run grep -E 'http_origin ~' "$mcr_template"
assert_rc 1 'no pattern match on the Origin header (another loopback port must not be trusted)'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'target: /etc/nginx/templates/mcr-dev.inc.template' 'the development overlay mounts the control-room template'
assert_contains "$nginx_dir/mcr-off.inc" '' 'the production include of the control room exists'
run grep -v '^[[:space:]]*#' "$nginx_dir/mcr-off.inc"
assert_eq "$(cat "$T_OUT")" '' 'the production include of the control room is empty'
run grep -n 'ssr-upgrade' "$T_ROOT/docker-compose.nginx.yml" "$nginx_dir/Dockerfile"
assert_rc 1 'the production service and image do not select the development variant'
assert_contains "$nginx_dir/Dockerfile" 'COPY docker/nginx/default.conf docker/nginx/*.inc /etc/nginx/conf.d/' 'the image ships the production include'
# Vite dependencies (#187): the Angular dev server serves its pre-bundled dependencies from the dot directory .angular,
# which the dotfile rule denies. Only the development overlay opens one narrow location (vite-deps-dev.inc); production
# must keep the dotfile rule absolute and allow no /@fs/ or other dot path. The production files are default.conf and
# every include the image COPY ships except the development variants (*-dev.inc).
prod_files=("$nginx_dir/default.conf")
for f in "$T_ROOT/docker/nginx"/*.inc; do case "$f" in *-dev.inc) ;; *) prod_files+=("$f") ;; esac; done
dotfile_rule=$(awk '/^    location ~ \/\\\. \{/,/^    \}/' "$nginx_dir/default.conf")
assert_eq "    location ~ /\\. {
        include /etc/nginx/conf.d/api-headers.inc;
        add_header Cache-Control \$edge_error_cache always;
        return 404;
    }" "$dotfile_rule" 'the dotfile rule of default.conf is "return 404" with only the security headers and the cache policy of an edge error added (#393, AK-31-10)'
include_line=$(grep -n '^    include /etc/nginx/conf.d/vite-deps.inc;' "$nginx_dir/default.conf" | head -1 | cut -d: -f1)
rule_line=$(grep -n '^    location ~ /\\\. {' "$nginx_dir/default.conf" | head -1 | cut -d: -f1)
if [ -n "$include_line" ] && [ -n "$rule_line" ] && [ "$include_line" -lt "$rule_line" ]; then pass 'vite-deps.inc is included before the dotfile rule (the first matching regex location wins)'; else fail 'vite-deps.inc is included before the dotfile rule (the first matching regex location wins)' "include line '$include_line', dotfile rule line '$rule_line'"; fi
run bash -c 'grep -v "^[[:space:]]*\(#\|$\)" "$1"' _ "$nginx_dir/vite-deps.inc"
assert_eq '' "$(cat "$T_OUT")" 'the production vite-deps.inc has no directive, only comments'
run bash -c 'grep -v "^[[:space:]]*#" "$@" | grep -F -e "/@fs" -e "/@vite" -e "/@id" -e "\\.angular"' _ "${prod_files[@]}"
assert_rc 1 'no production file mentions /@fs, /@vite, /@id or the .angular cache outside comments'
# The hashed admin bundles (admin-static.inc) match a dot only after a name without slash or dot, never a dot path.
allowed_dot_locations=$(printf '%s\n' '    location ~ ^/index\.php(/|$) {' '    location ~ \.php$ {' '    location ~ "^/api/admin/media/[a-f0-9-]{36}/preview/v[12]-[a-f0-9]{64}/[1-9][0-9]{0,3}\.webp$" {' '    location ~ /\. {' 'location ~ "^/admin/[a-z]+-[A-Za-z0-9_-]{8}\.(?:js|css)$" {' 'location ~* "^/(?!api/|admin/).*\.html$" {' 'location ~ "^/(?!api/|admin/|mcr/)(?:[^/]+/)*[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:m?js|css|woff2?)$" {' 'location ~* "^/(?!api/|admin/|mcr/).*\.(?:m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|webmanifest)$" {' 'location ~ "^/(?!api/|admin/|mcr/)(?:[^/]+/)*[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:m?js|css|woff2?)$" {' 'location ~* "^/(?!api/|admin/|mcr/).*\.(?:m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|webmanifest)$" {')
run bash -c 'grep -h "^[[:space:]]*location" "$@" | grep -F "\\."' _ "${prod_files[@]}"
assert_eq "$allowed_dot_locations" "$(cat "$T_OUT")" 'production locations match a dot only for index.php, *.php, the admin media preview thumbnails, the dotfile denial, the hashed admin bundles, the .html files of the static public mode and hashed/unhashed disk assets in both public modes'
run grep -rn 'vite-deps-dev' "$T_ROOT/docker-compose.nginx.yml" "$nginx_dir/Dockerfile"
assert_rc 1 'the production service and image do not select the development vite-deps variant'
dev_locations=$(grep -E '^[[:space:]]*location[[:space:]]' "$nginx_dir/vite-deps-dev.inc")
assert_eq 1 "$(printf '%s\n' "$dev_locations" | grep -c .)" 'the development vite-deps include declares exactly one location'
case "$dev_locations" in 'location ~ ^/@fs/app/\.angular/cache/'*'/vite/deps/'*) pass 'the development location is the Angular dependency cache directory only' ;; *) fail 'the development location is the Angular dependency cache directory only' "$dev_locations" ;; esac
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "/@vite|/@id|location (\^~|=|~\*?) */@fs|/@fs/ "' _ "$nginx_dir/vite-deps-dev.inc"
assert_rc 1 'the development location does not open /@vite, /@id or a bare /@fs/'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'source: ./docker/nginx/vite-deps-dev.inc' 'the development overlay mounts the vite-deps variant'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'target: /etc/nginx/conf.d/vite-deps.inc' 'the vite-deps variant replaces the empty production include'
# The location pattern is a positive allowlist; nginx matches the decoded URI but forwards the raw one, so the pattern is
# exercised as a pure function of the file with sample paths (grep -E accepts the same syntax as this pattern uses).
dev_pattern=$(sed -n 's/^location ~ \(.*\) {$/\1/p' "$nginx_dir/vite-deps-dev.inc")
assert_eq 1 "$(printf '%s\n' "$dev_pattern" | grep -c .)" 'the development location pattern can be extracted'
deps_dir=/@fs/app/.angular/cache/22.2.4/public/vite/deps
for sample in "$deps_dir/@angular_core.js" "$deps_dir/chunk-ABC123.js" "$deps_dir/@angular_core_rxjs-interop.js.map" "$deps_dir/_metadata.json"; do
  if printf '%s\n' "$sample" | grep -Eq -- "$dev_pattern"; then pass "the pattern allows $sample"; else fail "the pattern allows $sample"; fi
done
for sample in "$deps_dir/a/b.js" "$deps_dir/.env" "$deps_dir/" "$deps_dir/a%2fb.js" "$deps_dir/a%5cb.js" \
  "$deps_dir/a\\..\\..\\deps_ssr\\package.json" "$deps_dir/../../../../../../etc/passwd" "$deps_dir/a/../b.js" \
  "/@fs/app/.angular/cache/22.2.4/public/vite/deps_ssr/x.js" "/@fs/app/.angular/cache/22.2.4/public/vite/deps_ssr/" \
  "/@fs/app/.angular/cache/../public/vite/deps/x.js" "/@fs/app/.angular/cache/.hidden/public/vite/deps/x.js" \
  "/@fs/app/.angular/cache/22.2.4/pub\\lic/vite/deps/x.js" "/@fs/app/.angular/cache/22.2.4/public/vite/deps/x.js/y" \
  "/@fs/etc/passwd" "/@fs/app/.env" "/@fs/app/.angular/cache/22.2.4/public/vite/deps" "/@vite/client" "/.env" "/en"; do
  if printf '%s\n' "$sample" | grep -Eq -- "$dev_pattern"; then fail "the pattern rejects $sample"; else pass "the pattern rejects $sample"; fi
done
assert_contains "$nginx_dir/vite-deps-dev.inc" '    limit_except GET HEAD {' 'the development location allows GET and HEAD only'
# The admin dev server (admin-dev.inc) loads its dependencies below /admin/: the same allowlist, project admin only,
# with the same guards in front of proxy_pass to the admin watch (node:4201).
admin_inc="$nginx_dir/admin-dev.inc"
admin_pattern=$(sed -n 's/^location ~ \(\^\/admin\/@fs.*\) {$/\1/p' "$admin_inc")
assert_eq 1 "$(printf '%s\n' "$admin_pattern" | grep -c .)" 'the admin dependency location pattern can be extracted'
admin_deps=/admin/@fs/app/.angular/cache/22.2.4/admin/vite/deps
for sample in "$admin_deps/@angular_core.js" "$admin_deps/chunk-ABC123.js" "$admin_deps/_metadata.json"; do
  if printf '%s\n' "$sample" | grep -Eq -- "$admin_pattern"; then pass "the admin pattern allows $sample"; else fail "the admin pattern allows $sample"; fi
done
for sample in "$admin_deps/a/b.js" "$admin_deps/.env" "$admin_deps/" "$admin_deps/../../../../etc/passwd" \
  "/admin/@fs/app/.angular/cache/22.2.4/public/vite/deps/x.js" "/admin/@fs/app/.angular/cache/../admin/vite/deps/x.js" \
  "/admin/@fs/app/.env" "/admin/.env" "$deps_dir/@angular_core.js"; do
  if printf '%s\n' "$sample" | grep -Eq -- "$admin_pattern"; then fail "the admin pattern rejects $sample"; else pass "the admin pattern rejects $sample"; fi
done
admin_guard=$(grep -n '^    if (\$request_uri ~ ' "$admin_inc" | head -1 | cut -d: -f1)
admin_rewrite=$(grep -n '^    rewrite \^ \$uri break;$' "$admin_inc" | head -1 | cut -d: -f1)
admin_proxy=$(grep -n '^    proxy_pass http://node:4201;$' "$admin_inc" | head -1 | cut -d: -f1)
if [ -n "$admin_guard" ] && [ -n "$admin_rewrite" ] && [ -n "$admin_proxy" ] && [ "$admin_guard" -lt "$admin_rewrite" ] && [ "$admin_rewrite" -lt "$admin_proxy" ]; then pass 'the admin dependency location guards the raw target and rewrites before proxy_pass'; else fail 'the admin dependency location guards the raw target and rewrites before proxy_pass' "guard '$admin_guard', rewrite '$admin_rewrite', proxy_pass '$admin_proxy'"; fi
assert_eq "$(sed -n 's/^    if (\$request_uri ~ "\(.*\)") {$/\1/p' "$nginx_dir/vite-deps-dev.inc")" "$(sed -n 's/^    if (\$request_uri ~ "\(.*\)") {$/\1/p' "$admin_inc")" 'the admin dependency location uses the same raw target guard'
assert_contains "$admin_inc" '    limit_except GET HEAD {' 'the admin dependency location allows GET and HEAD only'
assert_contains "$nginx_dir/vite-deps-dev.inc" '        deny all;' 'every other method is denied'
# API and page locations inherit per_ip 20; media, disk assets, attachment uploads and development proxies override it
# with separate zones, so their connections do not consume the API budget.
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "^[[:space:]]*limit_conn[[:space:]]"' _ "$nginx_dir/default.conf"
assert_eq '    limit_conn per_ip 20;
        limit_conn per_ip_media 64;
        limit_conn per_ip_media 64;
        limit_conn attachment_upload 1;' "$(cat "$T_OUT")" 'default.conf keeps per_ip 20 and overrides only media and the admin media previews (64 each, in the media zone) and contact attachments (one body at a time)'
run bash -c 'cd "$1" && for f in *.inc; do case "$f" in *-dev.inc) ;; *) grep -v "^[[:space:]]*#" "$f" | grep -qE "limit_conn[[:space:]]" && echo "$f" ;; esac; done' _ "$nginx_dir"
assert_eq 'admin-static.inc
public-static.inc
ssr-assets.inc
ssr-media.inc' "$(cat "$T_OUT")" 'only the internal media listener and the three disk-serving includes set limit_conn among the production includes (the production ssr-upgrade.inc stays free of it)'
# Disk assets and PHP renditions each have their own zone; API and SSR pages keep per_ip 20.
assert_contains "$nginx_dir/limits.inc" 'limit_conn_zone $client_addr zone=per_ip_static:10m;' 'limits.inc declares the static zone, keyed by the resolved client address'
for f in public-static.inc admin-static.inc ssr-assets.inc; do
  conn=$(grep -v '^[[:space:]]*#' "$nginx_dir/$f" | grep 'limit_conn' | sed 's/^[[:space:]]*//')
  expected='limit_conn per_ip_static 128;'
  [ "$f" != ssr-assets.inc ] && [ "$f" != public-static.inc ] || expected="$expected
$expected"
  assert_eq "$expected" "$conn" "$f uses only per_ip_static 128 in each disk asset location"
  # the high cap is for files only: any other method must not reach node or PHP under it
  case "$(grep -v '^[[:space:]]*#' "$nginx_dir/$f" | tr -s ' \n' ' ')" in *'limit_conn per_ip_static 128; limit_except GET HEAD { deny all; }'*) pass "$f allows only GET and HEAD where it raises the cap" ;; *) fail "$f allows only GET and HEAD where it raises the cap" ;; esac
done
# In NGINX_PUBLIC_MODE=ssr both hashed and unhashed assets come from disk; pages that reach node keep per_ip 20.
# The hashed location comes first and alone adds immutable caching.
ssr_inc="$nginx_dir/ssr-assets.inc"
ssr_asset_pattern=$(sed -n 's/^location ~ "\(.*\)" {$/\1/p' "$ssr_inc")
assert_eq 1 "$(printf '%s\n' "$ssr_asset_pattern" | grep -c .)" 'the ssr hashed asset location pattern can be extracted'
assert_eq "$(sed -n 's/^location ~\* "\(.*\)" {$/\1/p' "$nginx_dir/public-static.inc" | grep webmanifest)" "$(sed -n 's/^location ~\* "\(.*\)" {$/\1/p' "$ssr_inc")" 'ssr unhashed assets have the static-mode extensions and exclusions'
ssr_unhashed=$(awk '/^location ~\* /,/^}/' "$ssr_inc" | grep -v '^[[:space:]]*#')
case "$ssr_unhashed" in *proxy_pass*|*fastcgi_pass*|*immutable*) fail 'unhashed ssr assets never proxy or cache immutably' ;; *'try_files $uri @asset_missing;'*) pass 'unhashed ssr assets only serve disk files or uncacheable 404s' ;; *) fail 'unhashed ssr assets have the disk-only fallback' ;; esac
ssr_asset_match() { printf '%s\n' "$1" | perl -ne 'BEGIN { $p = shift } exit(/$p/ ? 0 : 1)' "$ssr_asset_pattern"; }
for sample in /styles-ABCDEFGH.css /chunk-12345678.js /main-A1B2C3D4.js /en/chunk-12345678.js /media/fonts/inter-A1B2C3D4.woff2 /chunk-2fZg96T5.js /chunk-B0llck-t.js /chunk-ABC_EFGH.js; do
  if ssr_asset_match "$sample"; then pass "the ssr asset location matches $sample"; else fail "the ssr asset location matches $sample"; fi
done
for sample in / /en/about /sitemap.xml /robots.txt /en/missing-ABCDEFGH%252Ejs /styles.css /api/chunk-12345678.js /admin/main-ABCDEFGH.js /mcr/main-ABCDEFGH.js /en/blog/post-12345678 /api/pages/x-12345678.js; do
  if ssr_asset_match "$sample"; then fail "the ssr hashed asset pattern ignores $sample"; else pass "the ssr hashed asset pattern ignores $sample"; fi
done
ssr_asset=$(awk '/^location ~ / { inloc=1 } inloc { print } /^}/ { inloc=0 }' "$ssr_inc")
case "$ssr_asset" in *proxy_pass*) fail 'the ssr hashed asset location never proxies, so it cannot reach the SSR render' ;; *'try_files $uri @asset_missing;'*) pass 'the ssr hashed asset location never proxies, so it cannot reach the SSR render' ;; *) fail 'the ssr hashed asset location never proxies, so it cannot reach the SSR render' ;; esac
ssr_catch=$(awk '/^location \/ \{/,/^\}/' "$nginx_dir/public-ssr.inc")
case "$ssr_catch" in *limit_conn*) fail 'the ssr catch-all location keeps the inherited per_ip 20' ;; *proxy_pass*) pass 'the ssr catch-all location keeps the inherited per_ip 20' ;; *) fail 'the ssr catch-all location keeps the inherited per_ip 20' ;; esac
assert_eq 0 "$(grep -v '^[[:space:]]*#' "$nginx_dir/default.conf" | grep -c per_ip_static)" 'PHP locations never use the disk-only static zone (media has its own zone)'
media_block=$(awk '/^    location \^~ \/media\/ \{/,/^    \}/' "$nginx_dir/default.conf")
assert_contains "$limits" 'limit_conn_zone $client_addr zone=per_ip_media:10m;' 'media has its own zone keyed by the resolved client address'
assert_contains "$limits" 'limit_req_zone $client_addr zone=media_rate:10m rate=100r/s;' 'the media pace zone is declared, keyed by the resolved client address'
assert_eq '        limit_req zone=media_rate burst=256 delay=48;' "$(printf '%s\n' "$media_block" | grep -E '^[[:space:]]*limit_req[[:space:]]')" '/media/ paces renditions with one delayed limit_req (burst 256, first 48 undelayed, never a 429 for a NAT burst)'
for f in ssr-assets.inc public-static.inc; do
  assert_eq 1 "$(grep -vc '^[[:space:]]*#' "$nginx_dir/$f" >/dev/null; grep -v '^[[:space:]]*#' "$nginx_dir/$f" | grep -c 'add_header Cache-Control "no-cache" always;')" "$f revalidates unhashed files (no-cache, once)"
done
assert_eq '        limit_conn per_ip_media 64;' "$(printf '%s\n' "$media_block" | grep -E '^[[:space:]]*limit_conn[[:space:]]')" '/media/ overrides per_ip 20 with exactly one limit_conn, per_ip_media 64'
case "$(printf '%s\n' "$media_block" | grep -v '^[[:space:]]*#')" in *immutable*|*max-age*) fail 'media never caches past the next authorization check' ;; *) pass 'media never caches past the next authorization check' ;; esac
case "$media_block" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'media still reaches PHP authorization' ;; *) fail 'media still reaches PHP authorization' ;; esac
# The grid of the admin Media page asks for a whole page of thumbnails at once (#1816): they share the media budget instead of the
# per_ip 20 that the other API calls of that page need, and stay behind the session in PHP with the headers of /api.
preview_block=$(awk '/^    location ~ "\^\/api\/admin\/media\/\[a-f0-9-\]\{36\}\/preview\// {p=1} p {print} p && /^    \}/ {exit}' "$nginx_dir/default.conf")
assert_contains_text "$preview_block" 'v[12]-[a-f0-9]{64}/[1-9][0-9]{0,3}\.webp$" {' 'the admin media preview location matches exactly the preview route of the backend (id, profile, width, .webp)'
assert_eq '        limit_conn per_ip_media 64;' "$(printf '%s\n' "$preview_block" | grep -E '^[[:space:]]*limit_conn[[:space:]]')" 'admin media previews use exactly one limit_conn, per_ip_media 64, as /media/ does'
assert_eq '        limit_req zone=media_rate burst=256 delay=48;' "$(printf '%s\n' "$preview_block" | grep -E '^[[:space:]]*limit_req[[:space:]]')" 'admin media previews use the media pace zone with the burst of /media/'
assert_contains_text "$preview_block" 'include /etc/nginx/conf.d/api-headers.inc;' 'admin media previews carry the security headers of /api'
assert_contains_text "$preview_block" 'add_header Cache-Control $media_error_cache always;' 'admin media previews keep the cache policy of the error answers of /api'
assert_contains_text "$preview_block" 'try_files /nonexistent /index.php$is_args$args;' 'admin media previews still reach PHP and the session'
api_block=$(awk '/^    location \/api \{/,/^    \}/' "$conf")
assert_eq 0 "$(printf '%s\n' "$api_block" | grep -c '^[[:space:]]*limit_conn[[:space:]]')" 'the API location still inherits per_ip 20'
for f in ssr-upgrade-dev.inc vite-deps-dev.inc; do
  conn=$(grep -v '^[[:space:]]*#' "$nginx_dir/$f" | grep 'limit_conn' | sed 's/^[[:space:]]*//')
  conn_n=$(printf '%s' "$conn" | sed -n 's/^limit_conn per_ip_dev \([0-9]*\);$/\1/p')
  if [ -n "$conn_n" ] && [ "$conn_n" -gt 20 ] && [ "$(printf '%s\n' "$conn" | grep -c .)" = 1 ]; then pass "$f has exactly one limit_conn per_ip_dev line above the server's 20"; else fail "$f has exactly one limit_conn per_ip_dev line above the server's 20" "got '$conn'"; fi
done
# Each admin dev-server proxy needs its own override: Caddy multiplexes module requests over HTTP/2 (#1580).
for admin_location in '/admin/' '~ ^/admin/(?:reset-password|invitation|email)/?$' "~ $admin_pattern"; do
  admin_block=$(ADMIN_LOCATION="$admin_location" awk '$0 == "location " ENVIRON["ADMIN_LOCATION"] " {" { p = 1 } p { print } p && /^\}/ { exit }' "$admin_inc")
  assert_contains_text "$admin_block" 'proxy_pass http://node:4201;' "the admin dev location $admin_location proxies to the dev server"
  conn=$(printf '%s\n' "$admin_block" | grep -E '^[[:space:]]*limit_conn[[:space:]]' | sed 's/^[[:space:]]*//')
  assert_eq 'limit_conn per_ip_dev 1000;' "$conn" "the admin dev location $admin_location uses exactly one isolated connection budget"
done
# A limit_conn zone counts per key across all locations that use it: the dev locations need a zone of their own, or their
# many connections would add up with the 20 of the API locations in per_ip.
assert_contains "$nginx_dir/limits.inc" 'limit_conn_zone $client_addr zone=per_ip_dev:10m;' 'limits.inc declares the separate development zone, keyed by the resolved client address'
run bash -c 'cd "$1" && for f in default.conf *.inc; do case "$f" in limits.inc | *-dev.inc) ;; *) grep -v "^[[:space:]]*#" "$f" | grep -q "per_ip_dev" && echo "$f" ;; esac; done' _ "$nginx_dir"
assert_eq '' "$(cat "$T_OUT")" 'no production file uses the development zone per_ip_dev'
# The disk-serving ssr assets are an include of public-ssr.inc; the development overlay empties it, because the dev image has no
# browser build on disk and the Angular dev server serves the hashed names (a 404 from disk would drop the page's JavaScript).
assert_contains "$nginx_dir/public-ssr.inc" 'include /etc/nginx/conf.d/ssr-assets.inc;' 'the ssr mode takes its disk-served hashed assets from an include'
run bash -c 'grep -v "^[[:space:]]*\(#\|$\)" "$1"' _ "$nginx_dir/ssr-assets-dev.inc"
assert_eq '' "$(cat "$T_OUT")" 'the development ssr-assets-dev.inc has no directive, only comments'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'source: ./docker/nginx/ssr-assets-dev.inc' 'the development overlay mounts the empty variant'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'target: /etc/nginx/conf.d/ssr-assets.inc' 'the development overlay replaces the ssr assets include'
run grep -rn 'ssr-assets-dev' "$T_ROOT/docker-compose.nginx.yml" "$nginx_dir/Dockerfile"
assert_rc 1 'the production service and image do not select the development ssr assets variant'
# nginx matches the normalized $uri, but proxy_pass without a URI part forwards the raw request target: the location
# rejects unclean raw targets and rewrites to the normalized path before proxy_pass.
dev_inc="$nginx_dir/vite-deps-dev.inc"
guard_line=$(grep -n '^    if (\$request_uri ~ ' "$dev_inc" | head -1 | cut -d: -f1)
rewrite_line=$(grep -n '^    rewrite \^ \$uri break;$' "$dev_inc" | head -1 | cut -d: -f1)
proxy_line=$(grep -n '^    proxy_pass http://node:4000;$' "$dev_inc" | head -1 | cut -d: -f1)
if [ -n "$guard_line" ] && [ -n "$rewrite_line" ] && [ -n "$proxy_line" ] && [ "$guard_line" -lt "$rewrite_line" ] && [ "$rewrite_line" -lt "$proxy_line" ]; then pass 'the dev location rejects unclean raw targets, then rewrites to $uri, before proxy_pass'; else fail 'the dev location rejects unclean raw targets, then rewrites to $uri, before proxy_pass' "guard '$guard_line', rewrite '$rewrite_line', proxy_pass '$proxy_line'"; fi
guard_re=$(sed -n 's/^    if (\$request_uri ~ "\(.*\)") {$/\1/p' "$dev_inc")
assert_eq 1 "$(printf '%s\n' "$guard_re" | grep -c .)" 'the raw target guard can be extracted'
# matches_guard <raw target>: the guard regex is PCRE (\x5c), so perl evaluates it.
matches_guard() { GUARD="$guard_re" perl -e '$re = $ENV{GUARD}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in "$deps_dir/a\\..\\..\\deps_ssr\\x/../package.json" "$deps_dir/a%5cb.js" "$deps_dir/a%2fb.js" "$deps_dir/x/../y.js" \
  "$deps_dir//x.js" "$deps_dir/./x.js" "$deps_dir/x/..?v=1" "$deps_dir/a\\b.js?v=1"; do
  if matches_guard "$sample"; then pass "the guard rejects the raw target $sample"; else fail "the guard rejects the raw target $sample"; fi
done
for sample in "$deps_dir/@angular_core.js?v=abc123" "$deps_dir/chunk-ABC123.js" "$deps_dir/@angular_core_rxjs-interop.js.map?v=1"; do
  if matches_guard "$sample"; then fail "the guard lets the clean raw target $sample through"; else pass "the guard lets the clean raw target $sample through"; fi
done
# Edge zones and the SSR listener (#190). The token location has a burst (a form that renews its token right before
# sending must not get a 429; the average stays 60 per minute); the other zones keep their limits.
location_block() { awk -v loc="$2" 'index($0, "    location " loc " {") == 1 { p = 1 } p { print } p && /^    \}/ { exit }' "$1"; }
token=$(location_block "$conf" '= /api/forms/token')
case "$token" in *'        limit_req zone=token burst=5 nodelay;'*) pass 'the token location has limit_req zone=token burst=5 nodelay' ;; *) fail 'the token location has limit_req zone=token burst=5 nodelay' "$token" ;; esac
assert_eq 1 "$(printf '%s\n' "$token" | grep -c 'limit_req ')" 'the token location has exactly one limit_req'
assert_contains "$limits" 'limit_req_zone $client_addr zone=token:10m rate=60r/m;' 'the token zone still allows 60 requests per minute'
forms=$(location_block "$conf" '~ ^/(?:api/contact|api/(?:comments/submissions|account/comments|customer/comments)|api/newsletter/(?:subscribe|confirm)|contact(?:/thanks)?)/?$')
auth_re=$(sed -n 's/^    location ~ \(\^\/api\/(?:login|.*\) {$/\1/p' "$conf")
auth=$(location_block "$conf" "~ $auth_re")
upload=$(location_block "$conf" '= /api/admin/media')
case "$forms" in *'limit_req zone=forms burst=5 nodelay;'*) pass 'the forms location keeps zone=forms burst=5 nodelay' ;; *) fail 'the forms location keeps zone=forms burst=5 nodelay' ;; esac
case "$auth" in *'limit_req zone=auth burst=5 nodelay;'*) pass 'the auth location keeps zone=auth burst=5 nodelay' ;; *) fail 'the auth location keeps zone=auth burst=5 nodelay' ;; esac
case "$auth" in *'error_page 413 = @media_body_too_large;'*'error_page 429 = @media_rate_limited;'*) pass 'the auth rejections of the edge use the JSON error handlers, which are never stored' ;; *) fail 'the auth rejections of the edge use the JSON error handlers, which are never stored' ;; esac
case "$upload" in *'limit_req zone=upload burst=20 nodelay;'*) pass 'the upload location allows a burst of 20 without delay' ;; *) fail 'the upload location allows a burst of 20 without delay' ;; esac
assert_contains "$limits" 'limit_req_zone $upload_limit_key zone=upload:10m rate=60r/m;' 'the upload zone allows 60 POST requests per minute'
upload_map=$(awk '/^map \$request_method \$upload_limit_key \{/,/^\}/' "$limits")
assert_eq 'map $request_method $upload_limit_key {
    POST $client_addr;
    default "";
}' "$upload_map" 'only POST uses the resolved client address; other methods have an unlimited empty key'
assert_eq 1 "$(printf '%s\n' "$upload" | grep -c 'limit_req ')" 'the media location applies only the upload request limit'
case "$upload" in *'error_page 429 = @media_rate_limited;'*) pass 'upload rate rejection uses its JSON error handler' ;; *) fail 'upload rate rejection uses its JSON error handler' ;; esac
rate_limited=$(location_block "$conf" '@media_rate_limited')
for needle in 'include /etc/nginx/conf.d/api-headers.inc;' 'default_type application/problem+json;' 'add_header Cache-Control "private, no-store" always;' '"status":429'; do
  case "$rate_limited" in *"$needle"*) pass "upload 429 has $needle" ;; *) fail "upload 429 has $needle" "$rate_limited" ;; esac
done
# The 429 of the edge says when to come back, as the 429 of the application does: the clients of the sign-in read
# Retry-After. One request of the slowest zone that answers here (auth) is free again after 60 / rate seconds.
auth_rate=$(sed -n 's/^limit_req_zone \$client_addr zone=auth:10m rate=\([0-9]*\)r\/m;$/\1/p' "$limits")
assert_eq 10 "$auth_rate" 'the auth zone allows 10 requests per minute'
case "$rate_limited" in *"        add_header Retry-After $((60 / ${auth_rate:-1})) always;"*) pass 'the 429 of the edge carries Retry-After for one free request of the auth zone' ;; *) fail 'the 429 of the edge carries Retry-After for one free request of the auth zone' "$rate_limited" ;; esac
# Like the URI guards above, exercise extracted configuration without a daemon or network. Model nginx's leaky bucket
# with virtual milliseconds: the first POST is free, excess drains at the configured rate, and empty keys are uncounted.
# This checks the configured policy and JSON handler, not nginx execution (there is no daemon harness in this suite).
run perl -MJSON::PP - "$limits" "$conf" <<'PERL'
use strict;
use warnings;
sub read_file { open my $fh, '<', $_[0] or die $!; local $/; return <$fh>; }
my ($limits, $conf) = map { read_file($_) } @ARGV;
my ($map) = $limits =~ /map \$request_method \$upload_limit_key \{([^}]+)\}/;
my %keys = $map =~ /(POST|default)\s+(\$client_addr|"");/g;
my ($rate) = $limits =~ /limit_req_zone \$upload_limit_key zone=upload:\S+ rate=(\d+)r\/m;/;
my ($location) = $conf =~ /location = \/api\/admin\/media \{([^}]+)\}/;
my ($burst) = $location =~ /limit_req zone=upload burst=(\d+) nodelay;/;
my ($status) = $conf =~ /limit_req_status (\d+);/;
my ($handler) = $location =~ /error_page 429 = (@[\w]+);/;
my ($error) = $conf =~ /location \Q$handler\E \{(.*?)^    \}/ms;
my ($error_status, $body) = $error =~ /return (\d+) '([^']+)';/;
die "missing upload policy\n" unless $rate && defined $burst && $status && $error_status;
my %buckets;
sub request {
    my ($method, $now, $client) = @_;
    my $key = $keys{$method} // $keys{default};
    return 200 if $key eq '""';
    die "unexpected upload key\n" unless $key eq '$client_addr';
    my $bucket = $buckets{$client};
    unless ($bucket) { $buckets{$client} = [0, $now]; return 200; }
    my $excess = $bucket->[0] - ($now - $bucket->[1]) * $rate / 60 + 1000;
    $excess = 0 if $excess < 0;
    return $status if $excess > $burst * 1000;
    $buckets{$client} = [$excess, $now];
    return 200;
}
sub expect { die "$_[2]: expected $_[1], got $_[0]\n" unless $_[0] == $_[1]; }
# All thirty requests occur in the same millisecond: a stronger case than spreading them across a minute.
for (1..10) {
    expect(request('GET', 0, 'a'), 200, 'library list');
    expect(request('GET', 0, 'a'), 200, 'readiness poll');
    expect(request('POST', 0, 'a'), 200, 'multi-upload');
}
for (11..21) { expect(request('POST', 0, 'a'), 200, 'remaining burst'); }
expect(request('POST', 0, 'a'), 429, 'POST abuse');
expect($error_status, 429, 'JSON handler status');
my $problem = decode_json($body);
expect($problem->{status}, 429, 'problem status');
die "unexpected problem body\n" unless $problem->{title} eq 'Too Many Requests' && $problem->{type} eq 'about:blank';
expect(request('GET', 0, 'a'), 200, 'GET after POST exhaustion');
expect(request('HEAD', 0, 'a'), 200, 'HEAD after POST exhaustion');
expect(request('POST', 0, 'b'), 200, 'independent client');
expect(request('POST', 1000, 'a'), 200, 'one POST refills each second');
expect(request('POST', 1000, 'a'), 429, 'refill stays bounded');
for (0..59) { expect(request('POST', $_ * 1000, 'c'), 200, 'sustained 60 POSTs per minute'); }
print "20 GETs + 10 POSTs accepted; POST abuse selects problem+json 429; refill and client isolation bounded\n";
PERL
assert_rc 0 'the extracted upload policy accepts lists/polls plus multi-upload, limits POST abuse and returns JSON 429'
quota=$(awk '/^        media_upload:/,/^        contact_ip:/' "$T_ROOT/backend/config/packages/rate_limiter.yaml")
for needle in 'policy: fixed_window' 'limit: 2147483648' "interval: '1 hour'"; do
  case "$quota" in *"$needle"*) pass "the backend byte quota keeps $needle" ;; *) fail "the backend byte quota keeps $needle" ;; esac
done
# Only media upload admits a 20 MiB image plus multipart framing (#711).
assert_eq '    client_max_body_size 10m;' "$(grep -E '^    client_max_body_size ' "$conf")" 'the server keeps its 10m body limit'
assert_eq '        client_max_body_size 21m;' "$(printf '%s\n' "$upload" | grep 'client_max_body_size ')" 'the exact upload location allows 21m'
attachments=$(location_block "$conf" '= /api/contact/attachments')
assert_eq '        client_max_body_size 21m;' "$(printf '%s\n' "$attachments" | grep 'client_max_body_size ')" 'the contact attachment location allows 21m (#1027)'
assert_eq 4 "$(grep -c '^[[:space:]]*client_max_body_size ' "$conf")" 'only the media upload, the contact attachment upload and the telemetry location override the server body limit'
assert_contains "$limits" 'limit_conn_zone $client_addr zone=attachment_upload:10m;' 'the contact attachment connection zone is keyed by the resolved client address'
assert_eq 1 "$(printf '%s\n' "$attachments" | grep -c '^        limit_conn attachment_upload 1;$')" 'the contact attachment location admits one body per client at a time'
case "$attachments" in *'limit_req zone=upload burst=20 nodelay;'*) pass 'the contact attachment location uses the upload budget' ;; *) fail 'the contact attachment location uses the upload budget' "$attachments" ;; esac
case "$attachments" in *'try_files '* | *'rewrite '*) fail 'contact attachments do not redirect into the smaller front-controller limit' ;; *) pass 'contact attachments do not redirect into the smaller front-controller limit' ;; esac
case "$attachments" in *'error_page 413 = @media_body_too_large;'*'error_page 429 = @media_rate_limited;'*) pass 'contact attachment rejections use the JSON error handlers' ;; *) fail 'contact attachment rejections use the JSON error handlers' "$attachments" ;; esac
case "$upload" in *'fastcgi_pass $php_upstream;'*'include /etc/nginx/conf.d/fastcgi-php.inc;'*) pass 'upload dispatch retains its own body limit and the shared PHP parameters' ;; *) fail 'upload dispatch retains its own body limit and the shared PHP parameters' "$upload" ;; esac
case "$upload" in *'try_files '* | *'rewrite '*) fail 'upload does not redirect into the smaller front-controller limit' ;; *) pass 'upload does not redirect into the smaller front-controller limit' ;; esac
case "$upload" in *'error_page 413 = @media_body_too_large;'*) pass 'upload body rejection uses its JSON error handler' ;; *) fail 'upload body rejection uses its JSON error handler' ;; esac
too_large=$(location_block "$conf" '@media_body_too_large')
for needle in 'default_type application/problem+json;' 'add_header Cache-Control "private, no-store" always;' '"status":413'; do
  case "$too_large" in *"$needle"*) pass "upload 413 has $needle" ;; *) fail "upload 413 has $needle" "$too_large" ;; esac
done
assert_contains "$T_ROOT/docker/php/conf.d/app.ini" 'upload_max_filesize = 20M' 'PHP accepts a 20 MiB file'
assert_contains "$T_ROOT/docker/php/conf.d/app.ini" 'post_max_size = 21M' 'PHP allows multipart overhead above 20 MiB'
# Security headers on what nginx answers itself under /api (#393): every limit zone and the *.php 404 add them, the php
# location hides the application's copy so that no answer carries a header twice.
for block in "$forms" "$auth" "$token" "$upload" "$attachments" "$(location_block "$conf" '~ \\.php$')" "$(location_block "$conf" '/api')" "$(location_block "$conf" '~ /\\.')"; do
  case "$block" in *'include /etc/nginx/conf.d/api-headers.inc;'*) pass 'an nginx-answered /api location includes api-headers.inc' ;; *) fail 'an nginx-answered /api location includes api-headers.inc' "$block" ;; esac
done
php_block=$(location_block "$conf" '~ ^/index\\.php(/|$)')
for needle in 'fastcgi_hide_header X-Frame-Options;' 'fastcgi_hide_header X-Content-Type-Options;' 'include /etc/nginx/conf.d/api-headers.inc;'; do
  case "$php_block" in *"$needle"*) pass "the php location has: $needle" ;; *) fail "the php location has: $needle" "$php_block" ;; esac
done
assert_contains "$nginx_dir/api-headers.inc" 'add_header X-Frame-Options "deny" always;' 'api-headers.inc sets X-Frame-Options'
assert_contains "$nginx_dir/api-headers.inc" 'add_header X-Content-Type-Options "nosniff" always;' 'api-headers.inc sets X-Content-Type-Options'
# What the edge answers itself is never stored (AK-31-10): the 413 of a body limit and the 502 of an unavailable PHP
# upstream carry "no-store" on every path under /api, in every spelling, and on a route that does not exist yet. There
# is no daemon in this suite, so the choice of the location is modelled as nginx makes it: the path is decoded and
# normalized, an exact location wins, then the longest prefix if it is "^~", then the first regex in the order of the
# file, then the longest prefix. The model was compared with a running nginx for the same list (pull request 2833).
assert_contains "$conf" 'map "$status:$upstream_http_cache_control" $edge_error_cache {' 'the cache policy of an edge error depends on the status and the header of the upstream, not on the path'
run perl - "$conf" "$nginx_dir" <<'PERL'
use strict;
use warnings;
sub read_file { open my $fh, '<', $_[0] or die "$_[0]: $!"; local $/; return <$fh>; }
my ($file, $dir) = @ARGV;
my $conf = read_file($file);
my ($server) = $conf =~ /^server \{\n(.*?)^\}/ms or die "no server block\n";
my @locations;
while ($server =~ /^    location (.+?) \{\n(.*?)^    \}/msg) {
    my ($spec, $body) = ($1, $2);
    my ($kind, $value) = $spec =~ /^(=|\^~|~\*|~|@)\s*(.+)$/ ? ($1, $2) : ('prefix', $spec);
    $value =~ s/^"(.*)"$/$1/;
    push @locations, { kind => $kind, value => $value, body => $body, spec => $spec };
}
die "too few locations\n" if @locations < 20;
# The included files are other servers or serve the pages: none of their regex locations may take a path under /api.
my @foreign;
for my $inc (glob "$dir/*.inc") {
    next if $inc =~ m{/ssr-(?:api|media)\.inc$};
    my $text = read_file($inc);
    while ($text =~ /^location (~\*?) "?(.+?)"? \{$/mg) { push @foreign, [$1, $2, $inc]; }
}
sub normalize {
    my ($raw) = @_;
    (my $path = $raw) =~ s/\?.*//s;
    $path =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;
    $path =~ s{/+}{/}g;
    my @out;
    for my $segment (split m{/}, $path, -1) {
        next if $segment eq '.';
        if ($segment eq '..') { pop @out if @out > 1; next; }
        push @out, $segment;
    }
    return join('/', @out) || '/';
}
sub choose {
    my ($uri) = @_;
    for my $l (@locations) { return $l if $l->{kind} eq '=' && $l->{value} eq $uri; }
    my $prefix;
    for my $l (@locations) {
        next unless $l->{kind} eq 'prefix' || $l->{kind} eq '^~';
        next unless index($uri, $l->{value}) == 0;
        $prefix = $l if !$prefix || length($l->{value}) > length($prefix->{value});
    }
    return $prefix if $prefix && $prefix->{kind} eq '^~';
    for my $l (@locations) {
        next unless $l->{kind} eq '~' || $l->{kind} eq '~*';
        my $re = $l->{kind} eq '~*' ? qr/$l->{value}/i : qr/$l->{value}/;
        return $l if $uri =~ $re;
    }
    return $prefix;
}
sub named { my ($name) = @_; for my $l (@locations) { return $l if $l->{kind} eq '@' && '@' . $l->{value} eq $name; } die "no location $name\n"; }
my ($edge_re, $edge_value) = $conf =~ /^map "\$status:\$upstream_http_cache_control" \$edge_error_cache \{\n    "~(.+?)" "(.+?)";\n    default "";\n\}/m or die "edge map not found\n";
my ($media_path) = $conf =~ /^map \$request_uri \$media_request \{\n    ~(\S+) 1;/m or die "media path map not found\n";
my ($media_re, $media_value) = $conf =~ /^map "\$media_request:\$status:\$upstream_http_cache_control" \$media_error_cache \{\n    "~(.+?)" "(.+?)";/m or die "media map not found\n";
# The policies of one answer: every add_header Cache-Control of the answering location, with its maps resolved.
sub policies {
    my ($location, $raw, $status, $upstream) = @_;
    my @found;
    while ($location->{body} =~ /^\s*add_header Cache-Control (.+?)( always)?;$/mg) {
        my ($value, $always) = ($1, $2);
        next if $status >= 400 && !$always;
        if ($value eq '$edge_error_cache') { $value = "$status:$upstream" =~ /$edge_re/ ? $edge_value : ''; }
        elsif ($value eq '$media_error_cache') { $value = (($raw =~ /$media_path/ ? 1 : 0) . ":$status:$upstream") =~ /$media_re/ ? $media_value : ''; }
        else { $value =~ s/^"(.*)"$/$1/; }
        push @found, $value if $value ne '';
    }
    return @found;
}
my $bad = 0;
sub check {
    my ($status, $raw) = @_;
    my $uri = normalize($raw);
    for my $f (@foreign) {
        my $re = $f->[0] eq '~*' ? qr/$f->[1]/i : qr/$f->[1]/;
        if ($uri =~ $re) { print "BAD $raw is taken by a location of $f->[2]\n"; $bad++; return; }
    }
    my $location = choose($uri) or die "no location for $raw\n";
    my $answering = $location;
    if ($status == 502) {
        # The upstream fails where the request is passed on: in the location itself or behind its internal redirect.
        if ($location->{body} !~ /^\s*fastcgi_pass /m) {
            $location->{body} =~ m{^\s*try_files .*? /index\.php\$is_args\$args;$}m or die "$raw does not reach PHP\n";
            $answering = choose('/index.php');
        }
    } elsif ($location->{body} =~ /^\s*error_page $status = (\@\w+);$/m) {
        $answering = named($1);
    }
    my @policy = policies($answering, $raw, $status, '');
    my $ok = @policy == 1 && $policy[0] =~ /\bno-store\b/;
    $bad++ unless $ok;
    print(($ok ? 'ok ' : 'BAD '), "$status $raw -> location $location->{spec}", ($answering == $location ? '' : " -> $answering->{spec}"), ': ', (@policy ? join(' + ', @policy) : 'no policy'), "\n");
}
my @paths = qw(
  /api/customer/session /api/customer/logout /api/%63ustomer/session /api/customer//session /api/x/../customer/logout
  /api/customer/a-route-of-tomorrow /api/customer/login /api/customer/comments
  /api/me /api/account/register /api/session /api/logout /api/admin/users /api/admin/customers
  /api/forms/token /api/telemetry /api/newsletter/preferences /api/newsletter/unsubscribe
);
for my $path (@paths) { check($_, $path) for 413, 502; }
check(502, '/api/contact/attachments');
check(404, $_) for '/api/customer/login.php', '/api/customer/.env';
# An answer of the application keeps the policy it sends: the map adds nothing to it.
my @kept = policies(choose('/index.php'), '/api/customer/session', 401, 'no-cache, private');
if (@kept) { print "BAD an answer of the application gets a second policy: @kept\n"; $bad++; } else { print "ok an answer of the application keeps its own policy\n"; }
# And an answer that is no error gets none from the edge.
my @fine = policies(choose('/index.php'), '/api/customer/session', 200, '');
if (@fine) { print "BAD a 200 gets a policy of the edge: @fine\n"; $bad++; } else { print "ok a 200 gets no policy of the edge\n"; }
exit($bad ? 1 : 0);
PERL
assert_rc 0 'what the edge answers itself under /api is never stored: 413 and 502 on session, sign-out, other spellings and a route of tomorrow'
cp "$T_OUT" "$T_DIR/edge-errors.txt"
assert_eq 0 "$(grep -c '^BAD' "$T_DIR/edge-errors.txt")" "no path of the list is left without a policy ($(grep -c '^ok' "$T_DIR/edge-errors.txt") answers checked)"
assert_eq 41 "$(grep -c '^ok' "$T_DIR/edge-errors.txt")" 'the list holds 18 paths with 413 and 502, the attachment upload, two addresses nginx refuses and the two answers that stay as they are'
for spelled in '413 /api/%63ustomer/session -> location /api:' '502 /api/customer//session -> location /api -> ~ ^/index\.php(/|$):' '502 /api/x/../customer/logout -> location /api -> ~ ^/index\.php(/|$):' '413 /api/customer/a-route-of-tomorrow -> location /api:'; do
  assert_contains "$T_DIR/edge-errors.txt" "ok $spelled private, no-store" "the model follows nginx for: $spelled"
done
# Every location of the server that answers with the headers of the API states a cache policy for its own errors, so
# a location that is added later cannot leave the gap open again.
awk '
  /^    location .* \{$/ { name = $0; body = ""; open = 1; next }
  open { body = body $0 "\n" }
  open && /^    \}$/ { open = 0
    if (body ~ /include \/etc\/nginx\/conf.d\/api-headers.inc;/) { sub(/^    location /, "", name); sub(/ \{$/, "", name); print (body ~ /add_header Cache-Control [^;]+ always;/ ? "ok " : "BAD ") substr(name, 1, 70) } }' "$conf" >"$T_DIR/api-locations.txt"
assert_eq 0 "$(grep -c '^BAD' "$T_DIR/api-locations.txt")" "every location with the headers of the API states a cache policy for errors ($(grep '^BAD' "$T_DIR/api-locations.txt" | tr '\n' ' '))"
assert_eq 19 "$(grep -c '^ok' "$T_DIR/api-locations.txt")" 'nineteen locations of the server answer with the headers of the API'
# The auth zone covers every endpoint that takes a password (R-95-39, revised 2026-10-29, #301).
in_auth() { AUTH="$auth_re" perl -e '$re = $ENV{AUTH}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
samples=(
  /api/account/register
  /api/account/confirm
  /api/account/confirm/check
  /api/login
  /api/password/forgot
  /api/password/reset
  /api/invitations/accept
  /api/invitations/check
  /api/me/change-password
  /api/me/email
  /api/account/email/account/check
  /api/account/email/admin/confirm
  /api/customer/login
  /api/customer/login/
  /api/customer/login/confirm
  /api/customer/password/forgot
  /api/customer/password/check
  /api/customer/password/reset
  /api/customer/invitation/check
  /api/customer/invitation/accept
  /api/customer/confirm
  /api/customer/confirm/check
  /api/customer/register
  /api/customer/change-password
  /api/customer/email
  /api/customer/email/check
  /api/customer/email/confirm
  /api/customer/close
)
for sample in "${samples[@]}"; do
  if in_auth "$sample"; then pass "the auth zone covers $sample"; else fail "the auth zone covers $sample"; fi
done
samples=(
  /api/account
  /api/account/register/x
  /api/account/confirm/check/x
  /api/me
  /api/invitations
  /api/invitations/accept/x
  /api/me/change-password/x
  /api/forms/token
  /api/customer
  /api/customer/session
  /api/customer/logout
  /api/customer/me
  /api/customer/addresses
  /api/customer/devices
  /api/customer/export
  /api/customer/comments
  /api/customer/login/x
  /api/customer/loginx
  /api/customer/register/x
  /api/customer/password
  /api/customer/email/other
  /api/customers/login
  /api/admin/customers
)
for sample in "${samples[@]}"; do
  if in_auth "$sample"; then fail "the auth zone leaves $sample alone"; else pass "the auth zone leaves $sample alone"; fi
done
# The token pages of the admin (R-95-37): no access log, no referrer, never cached, in the static and the dev variant.
for f in admin-static.inc admin-dev.inc; do
  admin_token_re=$(sed -n 's/^location ~ \(.*reset-password.*\) {$/\1/p' "$nginx_dir/$f")
  for sample in /admin/reset-password /admin/invitation /admin/email /admin/email/; do
    if perl "$T_ROOT/bin/tests/fixtures/nginx-location-match.pl" "$admin_token_re" "$sample"; then
      pass "$f: the protected token location matches $sample"
    else
      fail "$f: the protected token location matches $sample"
    fi
  done
  token_location='location ~ ^/admin/(?:reset-password|invitation|email)/?$ {'
  token_page=$(awk -v opening="$token_location" 'index($0, opening) == 1 { p = 1 } p { print } p && /^\}/ { exit }' "$nginx_dir/$f")
  # The static variant takes its no-store from the shared admin index include.
  case "$token_page" in *'include /etc/nginx/conf.d/admin-index.inc;'*) token_page="$token_page
$(cat "$nginx_dir/admin-index.inc")" ;; esac
  for line in 'access_log off;' 'add_header Referrer-Policy "no-referrer" always;' 'add_header Cache-Control "no-store" always;'; do
    case "$token_page" in *"$line"*) pass "$f: the token pages have $line" ;; *) fail "$f: the token pages have $line" "$token_page" ;; esac
  done
done
assert_eq 12 "$(grep -c '^[[:space:]]*limit_req zone=' "$conf")" 'default.conf applies exactly twelve edge limit_req zones (media renditions, admin media previews, forms, auth, token, upload, contact attachment upload, telemetry, newsletter unsubscribe, the page of that address, newsletter token pages, newsletter preference API)'
assert_contains_text "$(location_block "$conf" '~ ^/api/newsletter/(?:preferences(?:/read)?|lists)/?$')" '        limit_req zone=token burst=20 nodelay;' 'the newsletter preference API is rate limited like the other public newsletter endpoints'
# The no-JS adapter (#264, R-31-11, R-31-14): a POST to /contact is for PHP and the forms zone, so a browser without
# JavaScript reaches PHP (403 without CSRF, 303 to the thanks page) and never an SSR 404. As a page the address belongs to
# the rendering server, which leads to it in one step (#3036); the SSR pages
# /<locale>/contact and /<locale>/contact/thanks must not match, they stay with the SSR server. The regex is PCRE, so
# perl evaluates it with sample paths like the SSR allowlist below.
forms_re='^/(?:api/contact|api/(?:comments/submissions|account/comments|customer/comments)|api/newsletter/(?:subscribe|confirm)|contact(?:/thanks)?)/?$'
assert_eq 1 "$(grep -Fxc -- "    location ~ $forms_re {" "$conf")" 'the forms location line is pinned exactly'
case "$forms" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'the forms location hands /contact to the php front controller, not to SSR' ;; *) fail 'the forms location hands /contact to the php front controller, not to SSR' "$forms" ;; esac
for owner in "$forms" "$(location_block "$conf" '~ ^/(?:api/newsletter/unsubscribe|newsletter/unsubscribe/[^/]+)/?$')"; do
  case "$owner" in *'        if ($website_page) {
            return 418;
        }'*'limit_req zone='*) pass 'a page address in a location for PHP goes back to the rendering server before a limit counts it' ;; *) fail 'a page address in a location for PHP goes back to the rendering server before a limit counts it' "$owner" ;; esac
done
website_re=$(awk '/^map "\$request_method:\$uri" \$website_page \{/ { p = 1; next } p && /" 1;$/ { sub(/^ *"~/, ""); sub(/" 1;$/, ""); print; exit }' "$conf")
page_of() { RE="$website_re" perl -e 'exit($ARGV[0] =~ /$ENV{RE}/ ? 0 : 1)' "$1"; }
for sample in GET:/contact HEAD:/contact/ GET:/contact/thanks GET:/newsletter/unsubscribe/x HEAD:/newsletter/unsubscribe/x/; do
  if page_of "$sample"; then pass "$sample is a page address"; else fail "$sample is a page address"; fi
done
for sample in POST:/contact POST:/newsletter/unsubscribe/x PUT:/contact GET:/api/contact GET:/api/newsletter/unsubscribe GET:/api/comments/submissions; do
  if page_of "$sample"; then fail "$sample stays with PHP"; else pass "$sample stays with PHP"; fi
done
website=$(location_block "$conf" '@website') website_token=$(location_block "$conf" '@website_token')
case "$website_token" in *'access_log off;'*'error_log /dev/null;'*'limit_req zone=token burst=20 nodelay;'*) pass 'the unsubscribe page keeps no log line and has the token budget' ;; *) fail 'the unsubscribe page keeps no log line and has the token budget' "$website_token" ;; esac
assert_eq "$(printf '%s\n' "$website" | sed 1d)" "$(printf '%s\n' "$website_token" | sed -e 1d -e '/access_log off;/d' -e '/error_log /d' -e '/limit_req /d')" 'both ways to the rendering server send and hide the same headers'
in_forms() { FORMS="$forms_re" perl -e '$re = $ENV{FORMS}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in /contact /contact/thanks /contact/ /contact/thanks/ /api/contact /api/comments/submissions /api/comments/submissions/ /api/account/comments /api/account/comments/ /api/customer/comments /api/customer/comments/; do
  if in_forms "$sample"; then pass "the forms location matches $sample"; else fail "the forms location matches $sample"; fi
done
for sample in /en/contact /en/contact/thanks /de/contact /contact/x /contacts /contact/thanks/x /api/contact/x /api/comments /api/comments/submissions/x /api/account/comments/x /api/customer/comments/x /api/customer/commentsx /api/customer /api/admin/comments; do
  if in_forms "$sample"; then fail "the forms location leaves $sample to SSR"; else pass "the forms location leaves $sample to SSR"; fi
done
assert_eq 1 "$(grep -c '^[[:space:]]*limit_conn per_ip 20;' "$conf")" 'default.conf has exactly one limit_conn per_ip 20;'
# Internal SSR listener (#190): node calls the API on 8081 instead of port 80, whose per-address connection budget all SSR
# calls would share. It is unpublished, refuses Caddy, serves GET/HEAD under /api/ only and never reaches the routes with a
# per-visitor budget.
ssr="$nginx_dir/ssr-api.inc"
ssr_code() { grep -v '^[[:space:]]*#' "$ssr"; }
assert_contains "$conf" 'include /etc/nginx/conf.d/ssr-api.inc;' 'default.conf includes the SSR listener'
inc_line=$(grep -n '^include /etc/nginx/conf.d/ssr-api.inc;' "$conf" | head -1 | cut -d: -f1)
fmt_line=$(grep -n '^log_format safe ' "$conf" | head -1 | cut -d: -f1)
if [ -n "$inc_line" ] && [ -n "$fmt_line" ] && [ "$inc_line" -gt "$fmt_line" ]; then pass 'the SSR listener is included at http level after the log format "safe" it uses'; else fail 'the SSR listener is included at http level after the log format "safe" it uses' "log_format '$fmt_line', ssr-api '$inc_line'"; fi
assert_eq 'listen 8081;' "$(ssr_code | grep -E '^[[:space:]]*listen[[:space:]]' | sed 's/^[[:space:]]*//')" 'the SSR listener listens only on 8081'
assert_eq 1 "$(ssr_code | grep -c '^server {')" 'ssr-api.inc declares exactly one server'
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "limit_req|limit_conn"' _ "$ssr"
assert_rc 1 'the SSR listener sets no limit_req or limit_conn (outside comments)'
assert_contains "$ssr" '    access_log /dev/stdout safe;' 'the SSR listener uses the query-free access log'
assert_contains "$ssr" '    add_header X-Request-Id $request_id always;' 'the SSR listener sets the request id'
assert_contains "$ssr" '    if ($trusted_edge) {' 'the SSR listener tests the trusted edge peer'
case "$(ssr_code | awk '/^    if \(\$trusted_edge\) \{/,/^    \}/')" in *'return 403;'*) pass 'the SSR listener refuses the trusted edge peer with 403' ;; *) fail 'the SSR listener refuses the trusted edge peer with 403' ;; esac
allow_re='^/api/(?:greeting|operator|site|navigation|legal/.+)$'
allow_line="    location ~ $allow_re {"
content_re='^/api/(?:feed|pages/(?:en|de|pl|fr|es|nl|it)/.*|blog/(?:posts|tags|categories|posts/(?:en|de|pl|fr|es|nl|it)/[^/]+|(?:categories|tags)/(?:en|de|pl|fr|es|nl|it)/.+|feed/(?:en|de|pl|fr|es|nl|it)))$'
media_re='^/api/media/(?:files/)?by-key/[a-z0-9][a-z0-9_-]*$'
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "^[[:space:]]*location" | sed "s/^[[:space:]]*//"' _ "$ssr"
assert_eq "location / {
location ~ $allow_re {
location ~ $content_re {
location ~ $media_re {
location = /api/comments {
location = /api/forms/token {
location = /api/newsletter/lists {
location = /index.php {" "$(cat "$T_OUT")" 'the SSR listener has exactly eight locations: 404 default, GET allowlist, pages and blog reads, media key lookup, comments, token, newsletter lists and internal front controller'
comments_block=$(location_block "$ssr" '= /api/comments')
assert_contains_text "$comments_block" 'limit_except GET HEAD {' 'SSR comments allow GET and HEAD only'
assert_contains_text "$comments_block" 'deny all;' 'SSR comments deny every other method'
assert_contains_text "$comments_block" 'try_files /nonexistent /index.php$is_args$args;' 'SSR comments reach the PHP front controller'
token_block=$(ssr_code | awk '/^    location = \/api\/forms\/token \{/,/^    \}/')
case "$token_block" in *'limit_except GET {'*'deny all;'*) pass 'the SSR token location allows GET (and HEAD) only, every other method is denied' ;; *) fail 'the SSR token location allows GET (and HEAD) only, every other method is denied' "$token_block" ;; esac
lists_block=$(ssr_code | awk '/^    location = \/api\/newsletter\/lists \{/,/^    \}/')
case "$lists_block" in *'limit_except GET HEAD {'*'deny all;'*'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR newsletter lists location allows GET and HEAD only and reaches the front controller (#1361)' ;; *) fail 'the SSR newsletter lists location allows GET and HEAD only and reaches the front controller (#1361)' "$lists_block" ;; esac
case "$token_block" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR token location hands requests to the internal front controller' ;; *) fail 'the SSR token location hands requests to the internal front controller' ;; esac
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "^[[:space:]]*location" | grep -c "forms"' _ "$ssr"
assert_eq 1 "$(cat "$T_OUT")" 'the SSR listener names /api/forms/ in exactly one location: the exact token path, nothing else below it'
allow_block=$(ssr_code | awk -v l="$allow_line" '$0 == l { p = 1 } p { print } p && /^    \}/ { exit }')
assert_eq 1 "$(ssr_code | grep -Fxc -- "$allow_line")" 'the SSR allowlist location line is pinned exactly'
case "$allow_block" in *'limit_except GET HEAD {'*'deny all;'*) pass 'the SSR allowlist allows GET and HEAD only, every other method is denied' ;; *) fail 'the SSR allowlist allows GET and HEAD only, every other method is denied' "$allow_block" ;; esac
case "$allow_block" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR allowlist hands requests to the internal front controller' ;; *) fail 'the SSR allowlist hands requests to the internal front controller' ;; esac
content_block=$(ssr_code | awk -v l="    location ~ $content_re {" '$0 == l { p = 1 } p { print } p && /^    \}/ { exit }')
assert_eq 1 "$(ssr_code | grep -Fxc -- "    location ~ $content_re {")" 'the SSR pages and blog location line is pinned exactly'
case "$content_block" in *'limit_except GET HEAD {'*'deny all;'*) pass 'the SSR pages and blog location allows GET and HEAD only' ;; *) fail 'the SSR pages and blog location allows GET and HEAD only' "$content_block" ;; esac
case "$content_block" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR pages and blog location hands requests to the internal front controller' ;; *) fail 'the SSR pages and blog location hands requests to the internal front controller' ;; esac
in_content() { CONTENT="$content_re" perl -e '$re = $ENV{CONTENT}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in /api/feed /api/pages/en/ /api/pages/de/ /api/pages/pl/ /api/pages/fr/ /api/pages/es/ /api/pages/nl/ /api/pages/it/ /api/pages/en/about /api/pages/de/a/b/c /api/blog/posts /api/blog/tags /api/blog/categories /api/blog/posts/de/hello /api/blog/categories/en/news/local /api/blog/tags/fr/x /api/blog/feed/de; do
  if in_content "$sample"; then pass "the SSR pages and blog location matches $sample"; else fail "the SSR pages and blog location matches $sample"; fi
done
for sample in /api/posts /api/categories /api/tags /api/sitemap /api/posts/ /api/feed/x /api/categories/x /api/tags/x /api/x /api/pages /api/pages/ /api/pages/en /api/pages/xx/ /api/pages/xx/about /api/admin/pages/en/x /api/admin/blog/posts /api/blog /api/blog/ /api/blog/posts/ /api/blog/posts/de /api/blog/posts/de/a/b /api/blog/comments /api/blog/sitemap.xml /api/blog/feed /api/blog/feed/de/x /api/blog/categories/en /api/blog/tags/xx/a /api/contact; do
  if in_content "$sample"; then fail "the SSR pages and blog location leaves $sample to the 404 default"; else pass "the SSR pages and blog location leaves $sample to the 404 default"; fi
done
media_block=$(ssr_code | awk -v l="    location ~ $media_re {" '$0 == l { p = 1 } p { print } p && /^    \}/ { exit }')
assert_eq 1 "$(ssr_code | grep -Fxc -- "    location ~ $media_re {")" 'the SSR media key location line is pinned exactly'
case "$media_block" in *'limit_except GET HEAD {'*'deny all;'*) pass 'the SSR media key location allows GET and HEAD only' ;; *) fail 'the SSR media key location allows GET and HEAD only' "$media_block" ;; esac
case "$media_block" in *'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR media key location hands requests to the internal front controller' ;; *) fail 'the SSR media key location hands requests to the internal front controller' ;; esac
in_media() { MEDIA="$media_re" perl -e '$re = $ENV{MEDIA}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in /api/media/by-key/start-hero /api/media/by-key/tile_1 /api/media/files/by-key/catalogue; do
  if in_media "$sample"; then pass "the media key location matches $sample"; else fail "the media key location matches $sample"; fi
done
for sample in '/api/media/by-key/../' /api/media/by-key/ /api/media/by-key/a/b /api/media/other /api/media/by-key/A /api/media/files/by-key/A /api/media/files/other /api/media/files/by-key/a/b /api/admin/media /media/x '/api/media/by-key/a%2f'; do
  if in_media "$sample"; then fail "the media key location leaves $sample to the 404 default"; else pass "the media key location leaves $sample to the 404 default"; fi
done
for word in forms contact admin login password upload media token; do
  case "$allow_re" in *"$word"*) fail "the SSR allowlist does not contain $word" ;; *) pass "the SSR allowlist does not contain $word" ;; esac
done
# The allowlist is a pure regex: exercise it with sample paths (nginx matches the decoded, normalized URI). It is PCRE
# (`(?:...)`), which GNU grep -E does not accept, so perl evaluates it like the raw-target guard above.
in_allowlist() { ALLOW="$allow_re" perl -e '$re = $ENV{ALLOW}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in /api/greeting /api/operator /api/site /api/navigation /api/legal/en/legal-notice /api/legal/de/privacy; do
  if in_allowlist "$sample"; then pass "the SSR allowlist allows $sample"; else fail "the SSR allowlist allows $sample"; fi
done
for sample in /api/forms/token /api/forms/ /api/operator/contact /api/operator/ /api/operator/x /api/contact /api/admin/media /api/login /api/password/reset \
  /api/media/x /api/health /api/greetings /api/sitemap /api/navigation/x /api/admin/navigation /api/legal /api/legal/ /api/news/x/comments /api/forms/token/api/greeting /greeting /en; do
  if in_allowlist "$sample"; then fail "the SSR allowlist rejects $sample"; else pass "the SSR allowlist rejects $sample"; fi
done
# Every public API path the website calls (#1094): derived from the frontend API client, not listed by hand. A path in a
# literal of the public API files must be served by one of the SSR locations, or be one of the calls that never reach the
# listener: the browser-only calls (contact POST and its attachment upload, the usage telemetry POST, session, sign-in, admin), the server-side session lookup for /login
# (/api/me carries the visitor's cookie, so it stays off the listener; the redirect then lands on the admin sign-in) and
# health. A new public GET route without an allowlist entry fails here instead of showing "not found" on a stack.
in_ssr_listener() { # $1: a path; matches any of the allowlist, content, media-key or token locations
  ALLOW="$allow_re" CONTENT="$content_re" MEDIA="$media_re" perl -e 'my $p = $ARGV[0]; exit(($p eq "/api/comments" || $p eq "/api/forms/token" || $p eq "/api/newsletter/lists" || grep { $p =~ /$ENV{$_}/ } qw(ALLOW CONTENT MEDIA)) ? 0 : 1)' "$1"
}
api_paths=$(cd "$T_ROOT/frontend" && find libs/core/api libs/core/contexts/*/api apps/public/src -name '*.ts' ! -name '*.spec.ts' ! -path '*/admin/*' ! -path '*/fake/*' -print0 |
  xargs -0 grep -hoE "[\"'\`](\\\$\{origin\})?/api/[A-Za-z0-9_/\${}-]+" |
  sed -E "s/^.//; s/^\\\$\{origin\}//; s/\\\$\{[^}]*[Qq]uery[^}]*\}//g; s/\\\$\{locale\}/en/g; s/\\\$\{collection\}/categories/g; s/\\\$\{[^}]*\}/x/g; s/\\\$\{[^}]*\$/x/" | sort -u)
assert_contains_text "$api_paths" '/api/pages/en/x' 'the derivation finds the managed pages call of the frontend'
assert_contains_text "$api_paths" '/api/navigation' 'the derivation finds the navigation call of the frontend'
assert_contains_text "$api_paths" '/api/blog/feed/en' 'the derivation finds the server-side feed call of the frontend'
missing=''
for path in $api_paths; do
  case "$path" in
    /api/ |\
    /api/me |\
    /api/me/email |\
    /api/me/addresses |\
    /api/session |\
    /api/contact |\
    /api/contact/* |\
    /api/comments/submissions |\
    /api/newsletter/subscribe |\
    /api/newsletter/confirm |\
    /api/newsletter/unsubscribe |\
    /api/newsletter/preferences* |\
    /api/login |\
    /api/logout |\
    /api/health |\
    /api/telemetry |\
    /api/admin/* |\
    /api/password/* |\
    /api/invitations/* |\
    /api/customer/* |\
    /api/account/*) continue ;;
  esac
  in_ssr_listener "$path" || missing="$missing $path"
done
assert_eq '' "$missing" 'every public API path of the frontend is served by the SSR listener (or is a browser-only call)'
for path in /api/me /api/me/email /api/me/addresses /api/account/register /api/account/confirm /api/account/confirm/check /api/customer/session /api/customer/login /api/customer/logout /api/customer/me; do
  if in_ssr_listener "$path"; then fail "the SSR listener refuses personal path $path"; else pass "the SSR listener refuses personal path $path"; fi
done

case "$(ssr_code | awk '/^    location \/ \{/,/^    \}/')" in *'return 404;'*) pass 'the SSR listener answers 404 for everything else' ;; *) fail 'the SSR listener answers 404 for everything else' ;; esac
case "$(ssr_code | awk '/^    location = \/index\.php \{/,/^    \}/')" in *'internal;'*'fastcgi_pass $php_upstream;'*'include /etc/nginx/conf.d/fastcgi-php.inc;'*) pass 'the SSR listener reaches PHP only through the internal front controller with the shared FastCGI parameters' ;; *) fail 'the SSR listener reaches PHP only through the internal front controller with the shared FastCGI parameters' ;; esac
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -Ei "x-forwarded-for|x_forwarded_for|client_addr|http_x_|proxy_set_header|proxy_pass"' _ "$ssr"
assert_rc 1 'the SSR listener trusts and forwards no client header and does not override $client_addr'
assert_contains "$conf" '    "~^8080:1:(?<forwarded_addr>' 'the forwarded address stays bound to port 8080, so the SSR listener 8081 keeps the connection address'
assert_contains "$nginx_dir/fastcgi-php.inc" 'fastcgi_param HTTP_X_FORWARDED_FOR $client_addr;' 'PHP gets the connection address from the SSR listener, a client X-Forwarded-For is replaced'
# Never published: no ports: entry names 8081 and Caddy proxies to nginx:8080 only.
run bash -c 'grep -n -E "(^|[^0-9])8081([^0-9]|$)" "$1"/docker-compose*.yml "$1"/docker/caddy/Caddyfile | grep -v "http://nginx:8081"' _ "$T_ROOT"
assert_rc 1 'no Compose file or the Caddyfile mentions 8081 except the SSR base URL default'
run bash -c 'for f in "$1"/docker-compose*.yml; do awk "/^[[:space:]]*ports:/ { p = 1; next } p && /^[[:space:]]*-/ { print FILENAME \": \" \$0; next } p && !/^[[:space:]]*(#|\$)/ { p = 0 }" "$f"; done | grep 8081' _ "$T_ROOT"
assert_rc 1 'no ports: list of any Compose file contains 8081'
assert_eq 'reverse_proxy nginx:8080 {' "$(grep -o 'reverse_proxy [^ ]*.*' "$T_ROOT/docker/caddy/Caddyfile" | head -2)" 'the Caddyfile has a single reverse_proxy, to nginx:8080'
assert_contains "$T_ROOT/docker-compose.node.yml" 'SSR_API_BASE_URL: ${SSR_API_BASE_URL_DOCKER:-http://nginx:8081}' 'the node service calls the SSR listener by default'
assert_contains "$T_ROOT/docker-compose.node.dev.yml" 'SSR_API_BASE_URL: ${SSR_API_BASE_URL_DOCKER:-http://nginx:8081}' 'the development node service calls the SSR listener by default'
assert_contains "$T_ROOT/.env.dist" 'SSR_API_BASE_URL_DOCKER=http://nginx:8081' '.env.dist defaults the Docker SSR base URL to the SSR listener'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'source: ./docker/nginx/ssr-api.inc' 'the development overlay mounts the SSR listener include'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'target: /etc/nginx/conf.d/ssr-api.inc' 'the SSR listener include replaces the one in the image'
# Media listener for the direct SSR server (#864): serves only GET/HEAD /media/ through the front controller, 404 elsewhere.
media_inc="$nginx_dir/ssr-media.inc"
media_code() { grep -v '^[[:space:]]*#' "$media_inc"; }
assert_contains "$conf" 'include /etc/nginx/conf.d/ssr-media.inc;' 'default.conf includes the SSR media listener'
assert_eq 'listen 8082;' "$(media_code | grep -E '^[[:space:]]*listen[[:space:]]' | sed 's/^[[:space:]]*//')" 'the SSR media listener listens only on 8082'
assert_eq 1 "$(media_code | grep -c '^server {')" 'ssr-media.inc declares exactly one server'
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "limit_req|proxy_pass|alias|X-Accel|sendfile"' _ "$media_inc"
assert_rc 1 'the SSR media listener sets no request-rate limit, proxy, alias or file offload'
assert_eq 'limit_conn ssr_media 200;
limit_conn_status 429;' "$(media_code | grep -E '^[[:space:]]*limit_conn' | sed 's/^[[:space:]]*//')" 'the SSR media listener caps concurrent requests with its own zone and answers 429'
assert_contains "$limits" 'limit_conn_zone $client_addr zone=ssr_media:1m;' 'the media zone is declared where all edge zones are'
run bash -c 'grep -v "^[[:space:]]*#" "$1" | grep -E "^[[:space:]]*location" | sed "s/^[[:space:]]*//"' _ "$media_inc"
assert_eq 'location / {
location ^~ /media/ {
location = /index.php {' "$(cat "$T_OUT")" 'the SSR media listener has exactly three locations: 404 default, /media/ and the internal front controller'
case "$(media_code | awk '/^    if \(\$trusted_edge\) \{/,/^    \}/')" in *'return 403;'*) pass 'the SSR media listener refuses the trusted edge peer with 403' ;; *) fail 'the SSR media listener refuses the trusted edge peer with 403' ;; esac
media_block=$(media_code | awk '/^    location \^~ \/media\/ \{/,/^    \}/')
case "$media_block" in *'limit_except GET HEAD {'*'deny all;'*'try_files /nonexistent /index.php$is_args$args;'*) pass 'the SSR media location allows GET and HEAD only and dispatches to the front controller' ;; *) fail 'the SSR media location allows GET and HEAD only and dispatches to the front controller' "$media_block" ;; esac
case "$(media_code | awk '/^    location \/ \{/,/^    \}/')" in *'private, no-store'*'return 404;'*) pass 'the SSR media listener answers 404 with private, no-store for everything else' ;; *) fail 'the SSR media listener answers 404 with private, no-store for everything else' ;; esac
run bash -c 'grep -n -E "(^|[^0-9])8082([^0-9]|$)" "$1"/docker-compose*.yml "$1"/docker/caddy/Caddyfile | grep -v "http://nginx:8082"' _ "$T_ROOT"
assert_rc 1 'no Compose file or the Caddyfile mentions 8082 except the SSR media base URL default'
run bash -c 'for f in "$1"/docker-compose*.yml; do awk "/^[[:space:]]*ports:/ { p = 1; next } p && /^[[:space:]]*-/ { print FILENAME \": \" \$0; next } p && !/^[[:space:]]*(#|\$)/ { p = 0 }" "$f"; done | grep 8082' _ "$T_ROOT"
assert_rc 1 'no ports: list of any Compose file contains 8082'
assert_contains "$T_ROOT/docker-compose.node.yml" 'SSR_MEDIA_BASE_URL: ${SSR_MEDIA_BASE_URL_DOCKER:-http://nginx:8082}' 'the node service forwards media to the media listener by default'
assert_contains "$T_ROOT/docker-compose.node.dev.yml" 'SSR_MEDIA_BASE_URL: ${SSR_MEDIA_BASE_URL_DOCKER:-http://nginx:8082}' 'the development node service forwards media to the media listener by default'
assert_contains "$T_ROOT/.env.dist" 'SSR_MEDIA_BASE_URL_DOCKER=http://nginx:8082' '.env.dist defaults the Docker SSR media URL to the media listener'
assert_contains "$T_ROOT/docker-compose.nginx.dev.yml" 'source: ./docker/nginx/ssr-media.inc' 'the development overlay mounts the SSR media listener include'
# Double-encoded media aliases (#868): a percent escape left in the first decoded segment never reaches the public proxy
# fallback (node proxies it back, a loop). nginx matches the once-decoded URI, so /%255fmedia/ arrives as /%5fmedia/.
alias_re='^/[^/]*%[0-9a-fA-F]{2}'
assert_contains "$conf" "    location ~ \"$alias_re\" {" 'default.conf rejects a percent escape in the first decoded segment'
alias_block=$(awk -v l="    location ~ \"$alias_re\" {" '$0 == l { p = 1 } p { print } p && /^    \}/ { exit }' "$conf")
case "$alias_block" in *'private, no-store'*'return 404;'*) pass 'the double-encoded alias location answers 404 with private, no-store at the edge' ;; *) fail 'the double-encoded alias location answers 404 with private, no-store at the edge' "$alias_block" ;; esac
case "$alias_block" in *proxy_pass*|*try_files*) fail 'the double-encoded alias location never proxies or dispatches' ;; *) pass 'the double-encoded alias location never proxies or dispatches' ;; esac
in_alias() { ALIAS="$alias_re" perl -e '$re = $ENV{ALIAS}; exit($ARGV[0] =~ /$re/ ? 0 : 1)' "$1"; }
for sample in /%5fmedia/unknown /m%65dia/x /%6dedia/original /%5fmedia /%25x/y; do
  if in_alias "$sample"; then pass "the alias rule rejects the decoded form $sample"; else fail "the alias rule rejects the decoded form $sample"; fi
done
for sample in /media/x /_media/x /en/contact /api/media /api/x%25y /blog/100%25 /; do
  if in_alias "$sample"; then fail "the alias rule leaves $sample alone"; else pass "the alias rule leaves $sample alone"; fi
done
alias_line=$(grep -n -F "location ~ \"$alias_re\" {" "$conf" | head -1 | cut -d: -f1)
dot_line=$(grep -n -F 'location ~ /\.' "$conf" | head -1 | cut -d: -f1)
if [ -n "$alias_line" ] && [ -n "$dot_line" ] && [ "$alias_line" -lt "$dot_line" ]; then pass 'the alias rule precedes the dotfile rule (the first matching regex location wins)'; else fail 'the alias rule precedes the dotfile rule (the first matching regex location wins)' "alias '$alias_line', dotfile '$dot_line'"; fi
# Newsletter path tokens and account query tokens never reach either edge log (R-95-37).
token_page_re=$(awk '
  $1 == "location" && $2 == "~" && /newsletter/ && /confirm-address/ { print $3 }
' "$conf")
for loc in '~ ^/(?:api/newsletter/unsubscribe|newsletter/unsubscribe/[^/]+)/?$' "~ $token_page_re"; do
  block=$(location_block "$conf" "$loc")
  assert_contains_text "$block" '        access_log off;' "the token location $loc keeps no access log"
  assert_contains_text "$block" '        error_log /dev/null;' "the token location $loc keeps no error log"
done
samples=(
  /newsletter/confirm/tok
  /newsletter/preferences/tok
  /en/newsletter/preferences/tok
  /en/my-account/confirm-address
  /en/my-account/reset-password
  /de/mein-konto/adresse-bestaetigen
  /de/mein-konto/passwort-zuruecksetzen
  /pl/moje-konto/potwierdz-adres
  /pl/moje-konto/zresetuj-haslo
  /fr/mon-compte/confirmer-adresse
  /fr/mon-compte/reinitialiser-mot-de-passe
  /es/mi-cuenta/confirmar-direccion
  /es/mi-cuenta/restablecer-contrasena
  /nl/mijn-account/bevestig-adres
  /nl/mijn-account/wachtwoord-herstellen
  /it/mio-account/conferma-indirizzo
  /it/mio-account/reimposta-password
  /de/my-account/reset-password
)
run node "$T_ROOT/bin/tests/fixtures/account-token-paths.mjs"
assert_rc 0 'the route table emits the localized confirmation paths'
while IFS= read -r sample; do
  samples+=("$sample" "$sample/")
done < "$T_OUT"
for sample in "${samples[@]}"; do
  if perl "$T_ROOT/bin/tests/fixtures/nginx-location-match.pl" "$token_page_re" "$sample"; then
    pass "the token page location matches $sample"
  else
    fail "the token page location matches $sample"
  fi
done
for sample in /en/account/register /de/konto/anmelden /en/account/reset-password/more /en/account/confirm-email/more /en/my-account/register /de/mein-konto/anmelden /en/my-account/reset-password/more /en/my-account/confirm-email/more; do
  if perl "$T_ROOT/bin/tests/fixtures/nginx-location-match.pl" "$token_page_re" "$sample"; then
    fail "the token location leaves $sample alone"
  else
    pass "the token location leaves $sample alone"
  fi
done
assert_contains "$conf" '${token_page}redacted;' 'the shared access log names a newsletter token page without its token'
# The unsubscribe link reaches PHP from its own location: a hand-off to the internal /index.php location would log the request line (the token) in its error log when PHP is down.
unsub_block=$(location_block "$conf" '~ ^/(?:api/newsletter/unsubscribe|newsletter/unsubscribe/[^/]+)/?$')
assert_contains_text "$unsub_block" '        fastcgi_pass $php_upstream;' 'the unsubscribe location talks to PHP itself'
case "$unsub_block" in *'try_files'*) fail 'the unsubscribe location does not hand over to /index.php (that location logs the token)' ;; *) pass 'the unsubscribe location does not hand over to /index.php (that location logs the token)' ;; esac
# nginx refuses to start on an unquoted regex that contains "{" (a map entry or a location): the Dev deploy of 5f45bfd9
# rolled back on "unexpected {" in the newsletter log map (#1247).
run bash -c 'cd "$1" && perl -ne '"'"'next if /^\s*#/; print "$ARGV:$.\n" if /^\s*~\S*\{/ || (/^\s*location\s+~\*?\s+([^"\s]\S*)\s+\{\s*$/ && $1 =~ /\{/); close ARGV if eof'"'"' default.conf *.inc' _ "$nginx_dir"
assert_eq '' "$(cat "$T_OUT")" 'every nginx regex with a brace is quoted, so nginx starts'
# Static public mode (#1344): every HTML file nginx serves itself gets the nonce policy of the SSR server, nonce = request id.
static_inc="$nginx_dir/public-static.inc"
assert_eq 2 "$(grep -c 'include /tmp/public-csp.inc;' "$static_inc")" 'the prerendered language page and every other .html file carry the nonce policy'
assert_contains "$static_inc" 'location ~* "^/(?!api/|admin/).*\.html$" {' 'a quoted, case-insensitive regex location catches every .html file, index.csr.html included, except under /api/ and /admin/'
csp_sh="$nginx_dir/entrypoint-public-csp.sh"
assert_contains "$T_ROOT/docker/nginx/Dockerfile" '/docker-entrypoint.d/25-public-csp.sh' 'the image generates the policy at container start'
assert_contains "$T_ROOT/docker-compose.nginx.yml" 'CSP_FRAME_SRC: ${CSP_FRAME_SRC:-}' 'nginx gets the embed origins from the same variable as the SSR server'
CSP_PUBLIC_INC="$T_DIR/csp-none.inc" sh "$csp_sh"
assert_contains "$T_DIR/csp-none.inc" "sub_filter '__CSP_NONCE__' \$request_id;" 'the placeholder becomes the request id'
assert_contains "$T_DIR/csp-none.inc" "script-src 'self' 'nonce-\$request_id' 'strict-dynamic'; style-src 'self' 'nonce-\$request_id'; style-src-attr 'unsafe-inline'" 'scripts and styles run only with the nonce'
assert_contains "$T_DIR/csp-none.inc" "frame-src 'none';" 'no frames without CSP_FRAME_SRC'
assert_not_contains "$T_DIR/csp-none.inc" "unsafe-eval" 'no unsafe-eval'
assert_contains "$T_DIR/csp-none.inc" 'add_header Cache-Control "private, no-store" always;' 'a page with a nonce is never cached'
CSP_FRAME_SRC='https://www.youtube-nocookie.com, http://plain.example,https://x.example:8443,*,https://a.b;evil' CSP_PUBLIC_INC="$T_DIR/csp-frames.inc" sh "$csp_sh"
assert_contains "$T_DIR/csp-frames.inc" 'frame-src https://www.youtube-nocookie.com https://x.example:8443;' 'only explicit https origins reach frame-src'
# The admin policy gets the same closed frame allowlist, so the embed preview works (#1341), and nothing else is widened.
CSP_ADMIN_INC="$T_DIR/admin-none.inc" CSP_PUBLIC_INC="$T_DIR/csp-none2.inc" sh "$csp_sh"
assert_contains "$T_DIR/admin-none.inc" "frame-src 'none';" 'the admin has no frames without CSP_FRAME_SRC'
assert_contains "$T_DIR/admin-none.inc" "script-src 'self' 'nonce-\$request_id'; style-src 'self' 'nonce-\$request_id';" 'admin CSP names the same nonce for scripts and styles'
assert_contains "$T_DIR/admin-none.inc" "frame-ancestors 'none'" 'admin CSP forbids framing'
assert_not_contains "$T_DIR/admin-none.inc" 'unsafe-inline' 'admin CSP has no unsafe-inline'
CSP_FRAME_SRC='https://www.youtube-nocookie.com, http://plain.example,*' CSP_ADMIN_INC="$T_DIR/admin-frames.inc" CSP_PUBLIC_INC="$T_DIR/csp-frames2.inc" sh "$csp_sh"
assert_contains "$T_DIR/admin-frames.inc" 'frame-src https://www.youtube-nocookie.com;' 'the admin takes only explicit https origins from CSP_FRAME_SRC'
# A missing build asset answers 404 with no-store instead of the SSR language-prefix redirect (issue 1417); pages are untouched.
asset_pattern=$(sed -n 's/^location ~\* "\(.*(?:m?js.*\)" {$/\1/p' "$static_inc")
assert_eq 1 "$(printf '%s\n' "$asset_pattern" | grep -c .)" 'the static asset location pattern can be extracted'
asset_match() { printf '%s\n' "$1" | perl -ne 'BEGIN { $p = shift } exit(/$p/i ? 0 : 1)' "$asset_pattern"; }
for sample in /chunk-ABC123.js /main-XYZ.js /styles-QQ.css /media/fonts/a.woff2 /logo.svg /main-XYZ.js.map /en/img/x.webp; do
  if asset_match "$sample"; then pass "the asset pattern matches $sample"; else fail "the asset pattern matches $sample"; fi
done
for sample in / /de/ /de /en/about /en/blog/post-1 /sitemap.xml /robots.txt /en/journal/launch-notes /api/pages/en/about \
  /api/admin/media/7/preview/cover.webp /api/media/x.svg /admin/chunk-ABCDEFGH.js /admin/favicon.ico /admin/assets/fonts/a.woff2 /admin/logo.svg /mcr/main.js; do
  if asset_match "$sample"; then fail "the asset pattern leaves $sample to the SSR"; else pass "the asset pattern leaves $sample to the SSR"; fi
done
assert_contains "$static_inc" '    try_files $uri @asset_missing;' 'a missing asset never falls through to the SSR'
asset_missing=$(awk '/^    location @asset_missing \{/,/^    \}/' "$conf")
case "$asset_missing" in *'add_header Cache-Control "no-store" always;'*'return 404;'*) pass 'a missing asset answers 404 with no-store' ;; *) fail 'a missing asset answers 404 with no-store' ;; esac
case "$asset_missing" in *proxy_pass*|*'return 30'*) fail 'a missing asset has no redirect or proxy' ;; *) pass 'a missing asset has no redirect or proxy' ;; esac
assert_contains "$nginx_dir/admin-static.inc" '    try_files $uri @asset_missing;' 'a missing hashed admin bundle is the same uncacheable 404'
run grep -n 'immutable.*always' "$nginx_dir/admin-static.inc"
assert_rc 1 'the immutable admin cache header is never sent on an error'
assert_contains "$static_inc" 'try_files $uri @ssr;' 'pages still reach the SSR'
run grep -n 'return 30' "$static_inc"
assert_rc 1 'nginx redirects no address of the website, the SSR server does (#3036)'
assert_contains "$static_inc" '|/index\.html(?:\?|$))") {' 'an address that ends in index.html reaches the SSR server'
finish
