#!/bin/sh
# PHP validates the origin. Here we only protect nginx syntax and select a listener.
set -eu
export LC_ALL=C
origin=${APP_PUBLIC_BASE_URL-}
case ${NGINX_HTTP_REDIRECT:-auto} in
  off) action=serve ;;
  auto)
    case "$origin" in
      http://*) action=serve ;;
      https://?*)
        case "${origin#https://}" in
          *[!a-z0-9.:-]*) action=stop ;;
          *) action=redirect ;;
        esac ;;
      *) action=stop ;;
    esac ;;
  *) echo 'NGINX_HTTP_REDIRECT must be auto or off' >&2; exit 1 ;;
esac
case "$action" in
  stop) echo 'APP_PUBLIC_BASE_URL cannot be used on the published HTTP listener' >&2; exit 1 ;;
esac
# Endpoint reporting runs the same decision without writing any files.
case ${1-} in
  --action) echo "$action"; exit 0 ;;
esac

dir=${HTTP_LISTENER_DIR:-/tmp}
: > "$dir/http-listen.inc"
: > "$dir/http-redirect.inc"
case "$action" in
  serve)
    echo 'listen 8088;' > "$dir/http-listen.inc"
    echo 'Serving published HTTP without redirect (NGINX_HTTP_REDIRECT=off or HTTP APP_PUBLIC_BASE_URL)' >&2 ;;
  redirect)
    cat > "$dir/http-redirect.inc" <<EOF
server {
    listen 8088;
    access_log /dev/stdout redirect;
    set \$referrer_policy no-referrer;
    include /etc/nginx/conf.d/security-headers.inc;
    add_header Cache-Control no-store always;
    return 308 $origin\$request_uri;
}
EOF
    ;;
esac
