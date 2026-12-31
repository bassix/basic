#!/bin/bash
# Caddyfile of the outer-TLS-proxy support (#1201): trusted proxies and the noindex header are fed from the environment and
# an empty value means none. Parsing runs in the pinned Caddy image; without Docker only the static checks run.
set -u
. "$(dirname "$0")/lib.sh"
conf="$T_ROOT/docker/caddy/Caddyfile"
assert_contains "$conf" 'trusted_proxies static {$CADDY_TRUSTED_PROXIES}' 'the trusted proxies come from the environment'
assert_contains "$conf" 'trusted_proxies_strict' 'the right-most untrusted address is the client'
assert_contains "$conf" 'header_up X-Forwarded-For {client_ip}' 'nginx receives exactly one client address'
assert_contains "$conf" 'header_up X-Forwarded-Port {forwarded_port}' 'the forwarded port is resolved, not forced'
assert_contains "$T_ROOT/docker/nginx/fastcgi-php.inc" 'fastcgi_param HTTP_X_FORWARDED_PORT $forwarded_port;' 'PHP gets the same validated port as the SSR (8080 only, digits only)'
assert_contains "$conf" 'header @noindex X-Robots-Tag "noindex, nofollow"' 'noindex is a response header'
assert_contains "$conf" 'header_down -Strict-Transport-Security' 'the copy of the application is removed: Caddy is the only source of transport security (R-94-02)'
assert_contains "$conf" 'header @hsts_subdomains Strict-Transport-Security "max-age=31536000; includeSubDomains"' 'the production policy is one year with subdomains'
assert_contains "$conf" 'header @hsts_host Strict-Transport-Security "max-age=31536000"' 'the host-only policy leaves the subdomains alone'
assert_contains "$conf" 'header @hsts_clear Strict-Transport-Security "max-age=0"' 'the way back makes browsers forget the policy'
assert_eq 3 "$(grep -cE '^[[:space:]]*header .*Strict-Transport-Security' "$conf")" 'no other line sets the header'
# The page for "not reachable right now" (#2095): one text, used by the maintenance mark, a failing upstream and an unreachable nginx.
page="$T_DIR/unavailable.html"
awk '/respond @page <<HTML/ {inside=1; next} /^[[:space:]]*HTML 503$/ {inside=0} inside {sub(/^\t\t/, ""); print}' "$conf" > "$page"
assert_contains "$page" '<!doctype html>' 'the page is a document of its own'
if grep -Eqi 'https?:|//|src=|href=|url\(|@import|<script' "$page"; then fail 'the page loads something'; else pass 'the page needs no other file'; fi
assert_contains "$page" 'color-scheme: light dark' 'the page follows the light or dark setting'
assert_contains "$page" '<html lang="en">' 'the page names its language'
assert_contains "$page" '<section lang="de">' 'the German text names its language'
[ "$(wc -c < "$page")" -lt 2048 ] && pass 'the page is smaller than 2 KB' || fail 'the page is too large'
assert_eq 3 "$(grep -c 'import unavailable' "$conf")" 'three situations give the same answer'
assert_contains "$conf" 'Retry-After 30' 'the answer says when to come back'
assert_contains "$conf" '@replaced status 502' 'the page stands in for a part that is being replaced'
assert_not_contains "$conf" '504 {' 'one slow request is not an update of the website'
if grep -E '^[[:space:]]*@replaced status .*50[34]' "$conf" >/dev/null; then fail 'a slow or refused request gets the page of an update'; else pass 'a 503 or 504 of the application passes unchanged'; fi
problem=$(sed -nE 's/^[[:space:]]*respond @api `(.*)` 503$/\1/p' "$conf")
if command -v jq >/dev/null 2>&1; then
  assert_eq '503 maintenance' "$(printf '%s' "$problem" | jq -r '"\(.status) \(.code)"')" 'the API gets problem JSON'
fi
assert_contains "$conf" 'not remote_ip 127.0.0.1' 'the health checks inside the container pass the maintenance page'
assert_not_contains "$T_ROOT/docker-compose.caddy.yml" '/data/maintenance' 'no timer opens a site whose database no running release can serve'
if ! docker info >/dev/null 2>&1; then echo "SKIP caddy adapt: no Docker daemon"; finish; fi
image=$(sed -nE 's#.*image: (caddy:[^ ]+).*#\1#p' "$T_ROOT/docker-compose.caddy.yml")
adapt() {
  docker run --rm -e CADDY_PORT=8443 -e "CADDY_TRUSTED_PROXIES=$1" -e "ROBOTS_NOINDEX=$2" -e "HSTS_POLICY=${3:-off}" -v "$conf:/etc/caddy/Caddyfile:ro" \
    "$image" caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile 2>/dev/null
}
adapt '' 0 > "$T_DIR/off.json"; adapt '10.0.0.0/8 192.0.2.1' 1 > "$T_DIR/on.json"
run jq -e '.apps.http.servers | all(.[]; (.trusted_proxies.ranges // []) == [] and .trusted_proxies_strict == 1)' "$T_DIR/off.json"
assert_rc 0 'an empty CADDY_TRUSTED_PROXIES parses and trusts no proxy'
run jq -e '.apps.http.servers | all(.[]; .trusted_proxies.ranges == ["10.0.0.0/8","192.0.2.1"])' "$T_DIR/on.json"
assert_rc 0 'listed proxies reach the server'
run jq -e '[.. | objects | select(.handler? == "headers") | .response.set["X-Robots-Tag"]? // empty] == [["noindex, nofollow"]]' "$T_DIR/on.json"
assert_rc 0 'the noindex header value is exact'
run jq -e '[.. | objects | select(.expression? == "\"1\" == \"1\"")] | length == 1' "$T_DIR/on.json"
assert_rc 0 'ROBOTS_NOINDEX=1 matches every request'
run jq -e '[.. | objects | select(.expression? == "\"0\" == \"1\"")] | length == 1' "$T_DIR/off.json"
assert_rc 0 'ROBOTS_NOINDEX=0 matches no request'
for policy in off host subdomains clear; do
  adapt '' 0 "$policy" > "$T_DIR/hsts-$policy.json"
  run jq -e --arg policy "$policy" '[.. | objects | .expression? // empty | select(. == "\"\($policy)\" == \"\($policy)\"")] | length == (if $policy == "off" then 0 else 1 end)' "$T_DIR/hsts-$policy.json"
  assert_rc 0 "HSTS_POLICY=$policy matches exactly the header it names"
done
# With a page of handle_errors Caddy writes an unanswered request as a DEBUG entry (#2095): one logger takes exactly these, with the same filter.
run jq -e '.logging.logs | (.default.exclude | index("http.log.error")) != null and (.default.level // "INFO") == "INFO"
  and .unanswered.level == "DEBUG" and .unanswered.include == ["http.log.error"]
  and .default.encoder.format == "filter" and .default.encoder == .unanswered.encoder' "$T_DIR/off.json"
assert_rc 0 'unanswered requests have a logger of their own, with the filter of the general one'
# Forwarded port against a live Caddy: directly the published port, from a trusted outer proxy its port (443 without one),
# never a port a client claims. Stays inside the pinned image and a throwaway network.
net="caddy-edge-$$"
docker network create "$net" >/dev/null 2>&1 || { echo "SKIP forwarded port: no network"; finish; }
cat > "$T_DIR/echo.py" <<'PY'
from http.server import *
class H(BaseHTTPRequestHandler):
    def do_GET(s):
        status = int(s.path[8:]) if s.path.startswith("/status/") else 200
        s.send_response(status)
        if status != 200:
            s.end_headers(); s.wfile.write(("application-%d\n" % status).encode()); return
        if s.path.startswith("/contact"): s.send_header("Strict-Transport-Security", "max-age=1; upstream-canary")
        s.end_headers(); s.wfile.write(("%s %s" % (s.headers.get("X-Forwarded-For"), s.headers.get("X-Forwarded-Port"))).encode())
    def log_message(*a): pass
HTTPServer(("", 8080), H).serve_forever()
PY
sed 's#reverse_proxy nginx:8080#reverse_proxy echo:8080#' "$conf" > "$T_DIR/Caddyfile.echo"
trap 'docker rm -f "echo-$net" "caddy-$net" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T_DIR"' EXIT
docker run -d --rm --name "echo-$net" --network "$net" --network-alias echo -v "$T_DIR/echo.py:/e.py:ro" python:3-alpine python /e.py >/dev/null
subnet=$(docker network inspect "$net" -f '{{(index .IPAM.Config 0).Subnet}}')
probe() { # <trusted proxies> <curl header args...>
  local proxies=$1; shift
  docker rm -f "caddy-$net" >/dev/null 2>&1
  docker run -d --rm --name "caddy-$net" --network "$net" -e CADDY_PORT=10310 -e "CADDY_TRUSTED_PROXIES=$proxies" \
    -v "$T_DIR/Caddyfile.echo:/etc/caddy/Caddyfile:ro" "$image" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  sleep 4
  docker run --rm --network "$net" curlimages/curl -sk --resolve "localhost:8443:$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "caddy-$net")" "$@" https://localhost:8443/
}
assert_eq 10310 "$(probe '' | sed -E 's/^[^ ]* //')" 'without an outer proxy the port is the published CADDY_PORT'
assert_eq 10310 "$(probe '' -H 'X-Forwarded-Port: 443' | sed -E 's/^[^ ]* //')" 'an untrusted client cannot set the forwarded port'
assert_eq 443 "$(probe "$subnet" -H 'X-Forwarded-Port: 443' -H 'X-Forwarded-For: 203.0.113.9' | sed -E 's/^[^ ]* //')" 'a trusted proxy forwards its port (nginx then hands it to PHP and the SSR)'
assert_eq 443 "$(probe "$subnet" -H 'X-Forwarded-For: 203.0.113.9' | sed -E 's/^[^ ]* //')" 'a trusted proxy without a port header means 443'
# Transport security against a live Caddy (#2142): one header from the policy on every answer, also where the application sends its
# own (the contact page), on a redirect-free 502 as well, and none at all when the policy is off.
hsts() { # <policy> <path> [Caddyfile]: every Strict-Transport-Security line of the answer
  docker rm -f "caddy-$net" >/dev/null 2>&1
  docker run -d --rm --name "caddy-$net" --network "$net" -e CADDY_PORT=10310 -e "HSTS_POLICY=$1" \
    -v "${3:-$T_DIR/Caddyfile.echo}:/etc/caddy/Caddyfile:ro" "$image" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  sleep 4
  docker run --rm --network "$net" curlimages/curl -sk -D - -o /dev/null --resolve "localhost:8443:$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "caddy-$net")" "https://localhost:8443$2" |
    tr -d '\r' | grep -i '^strict-transport-security:' | tr '[:upper:]' '[:lower:]' | sed 's/^strict-transport-security: //'
}
for path in / /contact; do
  assert_eq 'max-age=31536000; includesubdomains' "$(hsts subdomains "$path")" "production: exactly one header on $path"
  assert_eq 'max-age=31536000' "$(hsts host "$path")" "host only: exactly one header on $path, no subdomains"
  assert_eq '' "$(hsts off "$path")" "policy off: no header on $path"
  assert_eq 'max-age=0' "$(hsts clear "$path")" "policy clear: browsers forget it on $path"
done
assert_eq 'max-age=31536000; includesubdomains' "$(hsts subdomains / "$conf")" 'the page for an unreachable nginx carries the header too (no upstream in this network)'
# The maintenance answer against a live Caddy (#2095). answer <path> [curl arguments…]: status, Retry-After and the first heading.
answer() {
  local path=$1; shift
  docker run --rm --network "$net" curlimages/curl -sk -i "$@" --resolve "localhost:8443:$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "caddy-$net")" "https://localhost:8443$path" |
    tr -d '\r' | sed -nE -e '1s/^[^ ]+ ([0-9]+).*/\1/p' -e 's/^retry-after: /retry /Ip' -e 's/.*<h1>(.*)<\/h1>.*/\1/p' -e '/^application-50[34]$/p' -e 's/.*"code":"([a-z_]+)".*/\1/p' | paste -sd'|' -
}
serve() { # $1 Caddyfile
  docker rm -f "caddy-$net" >/dev/null 2>&1
  docker run -d --rm --name "caddy-$net" --network "$net" -e CADDY_PORT=10310 -v "$1:/etc/caddy/Caddyfile:ro" "$image" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  sleep 4
}
unavailable='503|retry 30|Back in a moment'
serve "$conf"
assert_eq "$unavailable" "$(answer /)" 'nginx cannot be reached: 503 with Retry-After and the page, no 502'
assert_eq "$unavailable" "$(answer /contact -X POST -d x=1)" 'a form that is sent meanwhile gets the same answer'
assert_eq '503|retry 30|maintenance' "$(answer /api/contact -X POST -d x=1)" 'a request to the API gets problem JSON'
serve "$T_DIR/Caddyfile.echo"
assert_eq "$unavailable" "$(answer /status/502)" 'nginx answers 502 while PHP or the SSR is replaced: the visitor gets the page'
assert_eq '504|application-504' "$(answer /status/504)" 'a slow request keeps its own answer'
assert_eq '503|application-503' "$(answer /status/503)" 'a 503 of the application keeps its own body'
assert_eq 200 "$(answer /)" 'control: the site is open'
docker exec "caddy-$net" sh -c 'mkdir -p /data/maintenance && touch /data/maintenance/on'
assert_eq "$unavailable" "$(answer /)" 'the mark closes the site without a reload'
assert_eq '503|retry 30|maintenance' "$(answer /api/health)" 'the API as well, as JSON'
assert_eq "$unavailable" "$(answer / -H 'X-Forwarded-For: 127.0.0.1' -H 'X-Real-IP: 127.0.0.1')" 'an untrusted peer cannot claim loopback'
docker exec "caddy-$net" wget --no-check-certificate -q -O /dev/null https://127.0.0.1:8443/nginx-health
assert_eq 0 $? 'a check from inside the container passes the mark'
docker exec "caddy-$net" rm -f /data/maintenance/on
assert_eq 200 "$(answer /)" 'the site is open as soon as the mark is gone'
# Kill the parent between the note and the mark. Use the live edge above and stand in only for the workers.
bash -eu -c '
  . "$T_ROOT/bin/lib/fs-probe.sh"
  . "$T_ROOT/bin/lib/worker-pause.sh"
  maintenance_mark=/data/maintenance/on
  . <(sed -n "/^page_known()/,/^}/p; /^mark_command=/p; /^maintenance_page()/,/^}/p" "$T_ROOT/bin/deploy-host.sh")
  dir=$1
  stack=$2
  dc() { shift 3; command docker exec "caddy-$stack" "$@"; }
  workers_awake() { printf "%s\n" worker media-worker; }
  workers_flush_policy() { :; }
  docker() {
    case "$1" in
      update) return 0 ;;
      stop) shift 3; printf "%s\n" "$@" > "$dir/stopped" ;;
      start) : > "$dir/stopped" ;;
      *) return 1 ;;
    esac
  }
  workers_persist_stop() { touch "$dir/closed"; }
  workers_pause "$stack" "$dir/note"
  echo closed > "$dir/note"
  kill -9 "$$"
' bash "$T_DIR" "$net"
assert_eq 137 $? 'deployment died before marking the edge'
for _ in {1..100}; do [ ! -e "$T_DIR/closed" ] || break; sleep 0.1; done
[ -f "$T_DIR/closed" ] && pass 'the watcher finished the closure' || fail 'the watcher did not finish the closure'
assert_eq '503|retry 30|maintenance' "$(answer /api/health)" 'the watcher closes the public API'
assert_eq $'worker\nmedia-worker' "$(cat "$T_DIR/stopped")" 'both workers remain stopped behind the page'
# A site that is reached by its IP address sends no server name (#3009): the check of a deployment must get the certificate of that address
# through the address it really uses, and pass the page that stands for everybody else.
inner=$(sed -nE 's/.*--connect-to ::([0-9.]+):8443\).*/\1/p' "$T_ROOT/bin/deploy-host.sh")
docker rm -f "caddy-$net" >/dev/null 2>&1
docker run -d --rm --name "caddy-$net" --network "$net" -e CADDY_PORT=10310 -e CADDY_DEFAULT_SNI=192.0.2.20 -e 'CADDY_SITE_ADDRESS=192.0.2.20:8443, 127.0.0.1:8443' \
  -v "$T_DIR/Caddyfile.echo:/etc/caddy/Caddyfile:ro" "$image" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
sleep 4
docker exec "caddy-$net" sh -c 'mkdir -p /data/maintenance && touch /data/maintenance/on'
docker cp -q "caddy-$net:/data/caddy/pki/authorities/local/root.crt" "$T_DIR/ip-root.crt" && chmod 0644 "$T_DIR/ip-root.crt"
behind() { # $1 the address of the connection
  docker run --rm --network "container:caddy-$net" -v "$T_DIR/ip-root.crt:/tmp/root.crt:ro" --entrypoint curl curlimages/curl -s --cacert /tmp/root.crt \
    --connect-to "::$1:8443" -o /dev/null -w '%{http_code}' https://192.0.2.20:10310/
}
assert_eq 200 "$(behind "$inner")" 'a site reached by its IP address passes the check behind the page'
assert_eq 000 "$(behind 127.0.0.1)" 'control: 127.0.0.1 gets the certificate of another address'
assert_eq 503 "$(docker run --rm --network "$net" curlimages/curl -sk -o /dev/null -w '%{http_code}' --connect-to "::caddy-$net:8443" https://192.0.2.20:10310/)" 'everybody else still sees the page'
# Keep the deployed service and volume declarations. Use the existing echo network
# instead of a fixed subnet and publish no host port.
docker rm -f "caddy-$net" >/dev/null
cat > "$T_DIR/edge.yml" <<YAML
services:
  nginx:
    image: python:3-alpine
  caddy:
    container_name: caddy-$net
    networks: !override [edge]
    ports: !reset []
networks:
  edge: !override {external: true, name: $net}
YAML
edge() {
  MEDIA_VOLUME_PATH="$T_DIR" MAIL_VOLUME_PATH="$T_DIR" APP_NAME="$net" CADDY_CONFIG_FILE="$T_DIR/Caddyfile.echo" \
    CADDY_TRUSTED_PROXIES="$subnet" CADDY_SITE_ADDRESS='localhost:8443, 127.0.0.1:8443' \
    docker compose --env-file /dev/null -p "$net" -f "$T_ROOT/docker-compose.yaml" -f "$T_ROOT/docker-compose.caddy.yml" -f "$T_DIR/edge.yml" "$@"
}
clean_edge() {
  docker rm -f "writer-$net" >/dev/null 2>&1 || true
  edge down --volumes >/dev/null
}
trap 'clean_edge; docker rm -f "echo-$net" "caddy-$net" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T_DIR"' EXIT
data_volume() { docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$1"; }
edge up -d --no-deps --wait --wait-timeout 60 caddy
assert_eq 0 $? 'control: the original service starts'
edge stop caddy
assert_eq 0 $? 'the edge is stopped before the one-off write'
for state in stopped replaced; do
  before=$(docker inspect -f '{{.Id}}' "caddy-$net")
  if [ "$state" = stopped ]; then
    edge run --name "writer-$net" --no-deps -T --entrypoint sh caddy -c 'mkdir -p /data/maintenance && touch /data/maintenance/on && sync -f /data/maintenance/on'
    assert_eq 0 $? 'the one-off writer sets the mark before first listen'
    writer=$(data_volume "writer-$net")
    docker rm "writer-$net" >/dev/null
  else
    writer=$(data_volume "caddy-$net")
    docker exec "caddy-$net" sh -c 'touch /data/maintenance/on && sync -f /data/maintenance/on'
    assert_eq 0 $? 'the running edge sets the mark before replacement'
  fi
  assert_eq "${net}_caddy_data" "$writer" "$state: the writer uses the project volume"
  edge up -d --no-deps --force-recreate --wait --wait-timeout 60 caddy
  assert_eq 0 $? "$state: Caddy starts against the live echo server"
  after=$(docker inspect -f '{{.Id}}' "caddy-$net")
  [ -n "$before" ] && [ -n "$after" ] && [ "$before" != "$after" ] && pass "$state: another container serves" || fail "$state: no replacement"
  assert_eq "$writer" "$(data_volume "caddy-$net")" "$state: the serving mount matches the writer"
  docker exec "caddy-$net" wget --no-check-certificate -q -O /dev/null https://127.0.0.1:8443/api/health
  assert_eq 0 $? "$state: loopback reaches the upstream while marked"
  forged=(-H 'X-Forwarded-For: 127.0.0.1' -H 'X-Real-IP: 127.0.0.1')
  assert_eq "$unavailable" "$(answer / "${forged[@]}")" "$state: a trusted proxy cannot claim the loopback exception"
  assert_eq '503|retry 30|maintenance' "$(answer /api/health "${forged[@]}")" "$state: the API also stays closed"
  docker exec "caddy-$net" rm -f /data/maintenance/on
  peer=$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "caddy-$net")
  assert_eq '127.0.0.1 443' "$(docker run --rm --network "$net" curlimages/curl -sk "${forged[@]}" --resolve "localhost:8443:$peer" https://localhost:8443/)" \
    "$state: the same trusted headers really select the forwarded loopback address"
done
clean_edge
trap 'docker rm -f "echo-$net" "caddy-$net" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T_DIR"' EXIT
# The error log of a failed upstream (a 502 while nginx restarts) never carries a newsletter token or a query (R-95-37).
docker rm -f "caddy-$net" >/dev/null 2>&1
docker run -d --rm --name "caddy-$net" --network "$net" -e CADDY_PORT=10310 -e "CADDY_TRUSTED_PROXIES=$subnet" -v "$conf:/etc/caddy/Caddyfile:ro" "$image" caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
sleep 4
for path in /de/newsletter/confirm/SECRETTOKEN1 /de/newsletter/preferences/SECRETTOKEN3 '/newsletter/unsubscribe/SECRETTOKEN2?x=1' '/contact?sig=SECRETQUERY' \
  /de//newsletter/./confirm/SECRETTOKEN4/index.html /de/%6eewsletter/confirm/SECRETTOKEN5; do
  peer=$(docker run --rm --network "$net" curlimages/curl -sk --path-as-is -w '%{local_ip}' -H 'X-Forwarded-For: 2001:db8::47' -H 'X-Real-IP: 192.0.2.73' -o /dev/null --resolve "localhost:8443:$(docker inspect -f "{{(index .NetworkSettings.Networks \"$net\").IPAddress}}" "caddy-$net")" "https://localhost:8443$path")
done
docker logs "caddy-$net" > "$T_DIR/caddy.log" 2>&1
assert_not_contains "$T_DIR/caddy.log" "$peer" 'the upstream failure omits the connecting proxy address'
if grep -Eq 'remote_ip|client_ip|2001:db8::47|192\.0\.2\.73' "$T_DIR/caddy.log"; then
  fail 'a 502 exposed the connection peer or a forwarded address'
else
  pass 'the edge omits peer and forwarded addresses'
fi
run grep '"uri":"/contact?redacted"' "$T_DIR/caddy.log"
assert_rc 0 'the request error reached the JSON encoder'
if grep -Eq '"(msg|error)"[[:space:]]*:' "$T_OUT"; then
  fail 'a request error retained free text that can include the peer'
else
  pass 'request errors omit both free-text fields'
fi
assert_contains "$T_DIR/caddy.log" '/de/newsletter/confirm/redacted' 'a 502 on a newsletter page names the page, not the token'
assert_contains "$T_DIR/caddy.log" '/de/newsletter/preferences/redacted' 'a 502 on the preference page names the page, not the token'
assert_contains "$T_DIR/caddy.log" '"uri":"/contact?redacted"' 'the query of another request is still dropped'
assert_eq 1 "$(grep -c '"uri":"/contact?redacted"' "$T_DIR/caddy.log")" 'each unanswered request is one line, not one of each logger'
assert_eq 6 "$(grep '"logger":"http.log.error"' "$T_DIR/caddy.log" | grep -c '"status":502')" 'and each line carries the status that says what happened'
if grep -qE 'SECRETTOKEN|SECRETQUERY' "$T_DIR/caddy.log"; then fail 'the error log kept a token or a query'; else pass 'no token and no query reaches the error log'; fi
finish
