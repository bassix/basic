#!/bin/bash
. "$(dirname "$0")/lib.sh"
entry="$T_ROOT/docker/nginx/entrypoint-http-redirect.sh"
export HTTP_LISTENER_DIR="$T_DIR"
check_listener() {
  local expected=$1 address=$2 switch=${3-auto}
  run env APP_PUBLIC_BASE_URL="$address" NGINX_HTTP_REDIRECT="$switch" sh "$entry"
  if [ "$expected" = stop ]; then
    assert_rc 1 "refuse unsafe configuration ($switch, $address)"
    assert_contains "$T_ERR" "${4-APP_PUBLIC_BASE_URL}" 'diagnostic identifies the key'
    if [ "$switch" = auto ]; then
      assert_eq 'APP_PUBLIC_BASE_URL cannot be used on the published HTTP listener' "$(cat "$T_ERR")" 'diagnostic omits the address'
    else
      assert_eq 'NGINX_HTTP_REDIRECT must be auto or off' "$(cat "$T_ERR")" 'diagnostic omits the switch'
    fi
    return
  fi
  assert_rc 0 "$switch $address starts"
  if [ "$expected" = serve ]; then
    assert_eq 'listen 8088;' "$(cat "$T_DIR/http-listen.inc")" 'publish the application'
    assert_eq '' "$(cat "$T_DIR/http-redirect.inc")" 'no redirect server'
  else
    assert_eq '' "$(cat "$T_DIR/http-listen.inc")" 'never publish the application'
    assert_contains "$T_DIR/http-redirect.inc" "return 308 $address\$request_uri;" 'literal origin and original URI'
  fi
}

for address in '' example.test ftp://a custom://a https:a https:// HTTPS://a https://A ' https://a' 'https://a ' \
  https://a/ https://a// https://a/path 'https://a?' 'https://a?q' 'https://a#f' https://a:+1 https://u@a https://u:p@a \
  https://u@@a 'https://a\b' 'https://a b' $'https://a\rb' $'https://a\nb' $'https://a\tb' $'https://a\001b' \
  https://0X7F000001 https://%61 https://a%2fb https://a_b https://bücher.test 'https://[abcd]' 'https://[127.0.0.1]' \
  'https://[1:2:3:4:5:6:7:8:]' 'https://[::ffff:999.1.1.1]' 'https://[fe80::1%25eth0]' 'https://[::1' 'https://[::1]:10210' \
  'https://a"' "https://a'" 'https://$host' 'https://a{}' 'https://a;' 'https://a; return 200;'; do
  check_listener stop "$address"
done
check_listener stop https://example.test invalid NGINX_HTTP_REDIRECT
# Syntax-safe but unhealthy in PublicOriginTest. nginx must not rewrite them.
for host in a:443 a:00443 a:00080 a: a:-1 a:xyz a:65536 a:999999999 999.1.1.1 256.1.1.1 example.123 1.2.3 \
  1.2.3.4.5 2130706433 192.000.002.010 0177.0.0.1 0x7f.0.0.1 0x7f000001 example.0x10 xn--; do
  check_listener redirect "https://$host"
done
for host in example.test localhost 192.168.1.25:10210 xn--bcher-kva.test a-b a:0 a:1 a:65535 a. a..b -a a- \
  "$(printf '%064d' 0 | tr 0 a)" "$(printf '%0254d' 0 | tr 0 a)"; do
  check_listener redirect "https://$host"
done
check_listener serve http://example.test
check_listener serve http://a:80
check_listener serve https://example.test off
check_listener serve 'https://a;' off

. "$T_ROOT/bin/_project.sh"
BLUE='' NC='' ENV_FILE="$T_DIR/settings"
labels() {
  run print_endpoints "$1" nginx
  assert_eq 2 "$(grep -Ec "$2" "$T_OUT")" "$1 website and health: $2"
}
unset APP_PUBLIC_BASE_URL NGINX_HTTP_REDIRECT
echo APP_PUBLIC_BASE_URL=https://example.test >"$ENV_FILE"
labels prod '308'
export NGINX_HTTP_REDIRECT=off
labels staging 'HTTP website|Database health'
echo NGINX_HTTP_REDIRECT=off >>"$ENV_FILE"
unset NGINX_HTTP_REDIRECT
labels prod 'HTTP website|Database health'
export NGINX_HTTP_REDIRECT=''
labels staging '308'
labels dev 'HTTP website|Database health'
export APP_PUBLIC_BASE_URL=''
labels prod 'does not start'
export APP_PUBLIC_BASE_URL=http://example.test
labels prod 'HTTP website|Database health'
finish
