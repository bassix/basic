# The admin as a static build (R-32-04, AK-32-01): frontend/dist/admin/browser, which the PHP image puts into
# backend/public/admin/ and the nginx image copies with backend/public, the server root. Every path that is not a file
# is a route of the app and gets index.html (deep links such as /admin/login).
location = /admin {
    include /etc/nginx/conf.d/security-headers.inc;
    absolute_redirect off;
    return 301 /admin/;
}

location /admin/ {
    include /etc/nginx/conf.d/security-headers.inc;
    add_header Cache-Control "no-cache" always;
    try_files $uri /admin/index.html;
}

# Bundles with a content hash in the name (main-<hash>.js, chunk-<hash>.js, styles-<hash>.css) never change.
location ~ "^/admin/[a-z]+-[A-Za-z0-9_-]{8}\.(?:js|css)$" {
    # Served from disk, never PHP: a high cap in a zone of its own (limits.inc), so a page load that fans out to 30+ parallel requests
    # is not answered 429 (#1441). API locations keep per_ip 20; /media/ has its own per_ip_media 64.
    limit_conn per_ip_static 128;
    limit_except GET HEAD {
        deny all;
    }
    include /etc/nginx/conf.d/security-headers.inc;
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri @asset_missing;
}

location = /admin/index.html {
    include /etc/nginx/conf.d/security-headers.inc;
    include /etc/nginx/conf.d/admin-index.inc;
}

# Links with a token in the query: no log, no referrer; the same index.html, served here without a redirect.
location ~ ^/admin/(?:reset-password|invitation|email)/?$ {
    access_log off;
    error_log /dev/null;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    # admin-index.inc sets Cache-Control: no-store: the page carries a one-time token in its query (R-95-37).
    include /etc/nginx/conf.d/admin-index.inc;
    rewrite ^ /admin/index.html break;
}
