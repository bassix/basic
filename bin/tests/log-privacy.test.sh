#!/bin/bash
# Tooling runs every *.test.sh for docker/ changes. No daemon or image needed.
set -u
. "$(dirname "$0")/lib.sh"

# Allow only the complete reviewed directives. Reject even an extra destination,
# a split directive or a shell echo that would need a new parsing rule.
nginx_logs() {
  awk '
    function reject() { print FILENAME ":" FNR ": unexpected logging configuration" > "/dev/stderr"; bad=1 }
    FNR == 1 { if (server) reject(); depth=0 }
    {
      sub(/^[[:space:]]+/, ""); sub(/[[:space:]]*#.*/, ""); sub(/[[:space:]]+$/, "")
      if ($0 ~ /server[[:space:]]*\{/ || $0 == "server") {
        if ($0 != "server {" || server) reject()
        server=1; own=0; servers++
      }
      if ($0 ~ /log_format/) {
        if ($0 == "log_format safe \047- $request_method $log_path $status $body_bytes_sent upstream_status=$upstream_status upstream_addr=$upstream_addr request_time=$request_time\047;") safe++
        else if ($0 == "log_format redirect \047- $request_method redirected $status $body_bytes_sent\047;") redirect++
        else reject()
      }
      if ($0 ~ /error_log/) {
        if ($0 != "error_log /dev/null;") reject()
        if (FILENAME ~ /\/default.conf$/ && !depth) discarded++
      }
      if ($0 ~ /access_log/) {
        format = FILENAME ~ /\/entrypoint-http-redirect.sh$/ ? "redirect" : "safe"
        if ($0 != "access_log off;" && $0 != "access_log /dev/stdout " format ";") reject()
        if (server && depth == 1) own++
      }
      if (server || FILENAME ~ /\/default.conf$/) {
        depth += gsub(/\{/, "{") - gsub(/\}/, "}")
        if (server && !depth) {
          if (!own) reject()
          server=0
        }
      }
    }
    END { exit (bad || server || servers < 4 || safe != 1 || redirect != 1 || discarded != 1) }
  ' "$@"
}

# What Caddy logs, word for word as reviewed: one filter, the global options with two loggers, nothing else in the file that logs. The pipeline has no
# Docker, so this text is what holds the filter there. Whoever changes it changes both files, and the review looks at the new wording. The second logger
# is for requests that nginx did not answer (#2095): Caddy writes those as DEBUG entries, so only this name may have that level.
cat > "$T_DIR/caddy.reviewed" <<'TEXT'
(private_log) {
format filter {
wrap json {
message_key ""
}
fields {
request>headers delete
request>remote_ip delete
request>client_ip delete
remote_ip delete
client_ip delete
remote_addr delete
error delete
msg delete
first_error>msg delete
request>uri regexp "^(/(?:[^?%]*?/)?newsletter[/.]+(?:confirm|unsubscribe|preferences)[/.]+).*|([?%]).*" "${1}${2}redacted"
}
}
}
{
admin off
auto_https disable_redirects
skip_install_trust
default_sni {$CADDY_DEFAULT_SNI:127.0.0.1}
persist_config off
servers {
protocols h1 h2
trusted_proxies static {$CADDY_TRUSTED_PROXIES}
trusted_proxies_strict
}
log {
exclude http.log.error
import private_log
}
log unanswered {
level DEBUG
include http.log.error
import private_log
}
}
TEXT
caddy_logs() { # $1 Caddyfile: without comments and indentation, everything before the answer pages is the reviewed text
  local rest="$T_DIR/caddy.rest"
  sed -E -e 's/^[[:space:]]+//' -e 's/(^|[[:space:]]+)#.*$//' -e 's/[[:space:]]+$//' -e '/^$/d' "$1" > "$T_DIR/caddy.text"
  : > "$rest"
  awk -v rest="$rest" '$0 == "(unavailable) {" { behind=1 } behind { print > rest; next } { print }' "$T_DIR/caddy.text" | cmp -s - "$T_DIR/caddy.reviewed" || return 1
  ! grep -Eq '^(log|log_[a-z]+|debug)([[:space:]]|$)|^\{$|^\(private_log\)' "$rest" || return 1
  ! grep -E '^import([[:space:]]|$)' "$rest" | grep -Fxvq 'import unavailable'
}

fpm_logs() {
  awk '
    /^[[:space:]]*#/ { next }
    /access[.]format/ {
      if (!sub(/\047access[.]format = "%m %s"\047/, "") || /access[.]format/) bad=1
      formats++
    }
    END { exit (bad || formats != 1) }
  ' "$1"
}

nginx="$T_ROOT/docker/nginx"
caddy="$T_ROOT/docker/caddy/Caddyfile"
php="$T_ROOT/docker/php/Dockerfile"
run nginx_logs "$nginx"/*
assert_rc 0 'every nginx listener owns a safe log and HTTP errors go to /dev/null'
run caddy_logs "$caddy"
assert_rc 0 'both Caddy loggers remove addresses, headers and free text'
run fpm_logs "$php"
assert_rc 0 'PHP-FPM logs only method and status'

# Mutate the real inputs so a stale substitution also fails the test.
mkdir "$T_DIR/nginx"
cp "$nginx"/* "$T_DIR/nginx/"
reject_nginx() {
  sed "$2" "$nginx/$1" >"$T_DIR/nginx/$1"
  run nginx_logs "$T_DIR/nginx"/*
  assert_rc 1 "$3"
  cp "$nginx/$1" "$T_DIR/nginx/$1"
}
for field in remote_addr client_addr realip_remote_addr http_x_forwarded_for proxy_add_x_forwarded_for http_forwarded; do
  reject_nginx default.conf "s/log_format safe '/log_format safe '\$$field /" "reject $field in safe"
  reject_nginx default.conf "s/log_format redirect '/log_format redirect '\$$field /" "reject $field in redirect"
  reject_nginx entrypoint-http-redirect.sh "s|/dev/stdout|/var/log/\$$field|" "reject $field in redirect destination"
done
for file in default.conf ssr-api.inc ssr-media.inc entrypoint-http-redirect.sh; do
  reject_nginx "$file" '/access_log \/dev\/stdout/d' "reject inherited logging in $file"
done
reject_nginx default.conf '/^error_log/d' 'reject missing HTTP error suppression'
reject_nginx admin-dev.inc 's|/dev/null|/dev/stderr|' 'reject a location logging errors'
reject_nginx default.conf 's/ upstream_status=.*;/;/' 'reject loss of upstream diagnostics'

for field in 'request>headers' 'request>remote_ip' 'request>client_ip' remote_ip client_ip remote_addr error msg message_key; do
  sed "/^[[:space:]]*$field /d" "$caddy" >"$T_DIR/Caddyfile"
  run caddy_logs "$T_DIR/Caddyfile"
  assert_rc 1 "reject missing Caddy protection for $field"
done
cat "$caddy" >"$T_DIR/Caddyfile"
printf 'log extra {\n  format json\n}\n' >>"$T_DIR/Caddyfile"
run caddy_logs "$T_DIR/Caddyfile"
assert_rc 1 'reject a further unfiltered logger'
reject_caddy() { # $1 sed expression, $2 description
  sed "$1" "$caddy" >"$T_DIR/Caddyfile"
  cmp -s "$caddy" "$T_DIR/Caddyfile" && fail "$2: the expression changes nothing"
  run caddy_logs "$T_DIR/Caddyfile"
  assert_rc 1 "$2"
}
# What is reviewed as one text stays one text: every one of these once passed the check, or would let something through.
nl='\
'
reject_caddy '/log unanswered {/,/}/s/import private_log/format json/' 'reject a second logger without the filter'
reject_caddy '/log unanswered {/,/}/s/include http.log.error/include http/' 'reject DEBUG entries of anything but unanswered requests'
reject_caddy '/log unanswered {/,/}/d' 'reject losing the requests that nginx did not answer'
reject_caddy '/log unanswered {/,/}/s/level DEBUG/level INFO/' 'reject a level at which Caddy does not show them'
reject_caddy '/^	log {/,/}/s/exclude http.log.error/level DEBUG/' 'reject DEBUG entries in the general logger'
reject_caddy "/^	log {/,/}/s/import private_log/import private_log${nl}format json/" 'reject a second format behind the filter'
reject_caddy "s/^\\(.*\\)request>remote_ip delete/&${nl}request>remote_ip hash/" 'reject a second rule for a field'
reject_caddy '/request>uri regexp/d' 'reject losing the rule for the address'
reject_caddy '/request>uri regexp/s/|(\[?%\])\.\*//' 'reject a rule that lets the query through'
reject_caddy '/first_error>msg/d' 'reject losing the first error of a failed error page'
reject_caddy "s/^	admin off/&${nl}debug/" 'reject the DEBUG level for everything'
reject_caddy "/^	tls internal/s/\$/${nl}log/" 'reject an access log of the site'
reject_caddy "/^	tls internal/s/\$/${nl}log_append peer {remote_host}/" 'reject a further field from the site'
reject_caddy "/^	tls internal/s/\$/${nl}import \/etc\/caddy\/more/" 'reject an import into the site'
reject_caddy "s/^(unavailable) {/{${nl}debug${nl}}${nl}&/" 'reject a second block of global options'
sed -e '/^[[:space:]]*#/d' -e 's/^	/    /' "$caddy" >"$T_DIR/Caddyfile"
run caddy_logs "$T_DIR/Caddyfile"
assert_rc 0 'control: comments and indentation are free'
for field in '%R' '%{REMOTE_ADDR}e' '%{HTTP_X_FORWARDED_FOR}e'; do
  sed "s/%m %s/$field %m %s/" "$php" >"$T_DIR/Dockerfile"
  run fpm_logs "$T_DIR/Dockerfile"
  assert_rc 1 "reject PHP-FPM address placeholder $field"
done
finish
