# Internal media listener for the direct SSR server (#864). The node container forwards /media/ requests to
# SSR_MEDIA_BASE_URL (default http://nginx:8082), because the SSR API listener 8081 deliberately denies media. Every byte
# still reaches the same fresh database authorization as on port 80: the front controller decides, never a file alias.
#
# Attack surface: the listener is never published, refuses the trusted edge peer (Caddy) and serves exactly GET and HEAD
# under /media/. Everything else, including admin, uploads, storage guesses and the whole SSR API, answers 404 with
# private, no-store. It has no limit_req, like 8081: the visitor's page request passed the edge limits and PHP's
# application limits are unchanged. One limit_conn ceiling (zone ssr_media, 200 concurrent requests, then 429) bounds a
# looping or compromised node container; it is generous because every visitor shares the node container's address.
server {
    listen 8082;
    server_name _;
    root /var/www/html/backend/public;
    access_log /dev/stdout safe;
    limit_conn ssr_media 200;
    limit_conn_status 429;
    add_header X-Request-Id $request_id always;

    if ($trusted_edge) {
        return 403;
    }

    location / {
        include /etc/nginx/conf.d/api-headers.inc;
        add_header Cache-Control "private, no-store" always;
        return 404;
    }

    location ^~ /media/ {
        limit_except GET HEAD {
            deny all;
        }
        include /etc/nginx/conf.d/api-headers.inc;
        add_header Cache-Control $media_error_cache always;
        try_files /nonexistent /index.php$is_args$args;
    }

    location = /index.php {
        internal;
        set $php_upstream php:9000;
        fastcgi_pass $php_upstream;
        include /etc/nginx/conf.d/fastcgi-php.inc;
        fastcgi_hide_header X-Content-Type-Options;
        fastcgi_hide_header X-Frame-Options;
        include /etc/nginx/conf.d/api-headers.inc;
        add_header Cache-Control $media_error_cache always;
    }
}
