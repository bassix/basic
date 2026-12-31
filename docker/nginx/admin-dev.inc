location = /admin {
    include /etc/nginx/conf.d/security-headers.inc;
    absolute_redirect off;
    return 301 /admin/;
}

# The admin dev server loads its pre-bundled dependencies below its base: /admin/@fs/app/.angular/cache/<version>/admin/
# vite/deps/<file>. The dot segment would hit the dotfile rule of default.conf, which comes after this include. Same
# narrow allowlist and guards as vite-deps-dev.inc (GET/HEAD, raw-target check, normalized path), project admin only.
location ~ ^/admin/@fs/app/\.angular/cache/[0-9][0-9A-Za-z.-]*/admin/vite/deps/[A-Za-z0-9_@-][A-Za-z0-9_@.-]*$ {
    limit_except GET HEAD {
        deny all;
    }
    if ($request_uri ~ "^[^?]*(?:[%\x5c]|//|/\.\.?(?:/|\?|$))") {
        return 404;
    }
    rewrite ^ $uri break;
    limit_conn per_ip_dev 1000;
    proxy_pass http://node:4201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
}

location /admin/ {
    include /etc/nginx/conf.d/security-headers.inc;
    # Caddy multiplexes dev-server modules over HTTP/2; keep them out of the API connection budget.
    limit_conn per_ip_dev 1000;
    proxy_pass http://node:4201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
}

location ~ ^/admin/(?:reset-password|invitation|email)/?$ {
    access_log off;
    error_log /dev/null;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    # The page carries a one-time token in its query (R-95-37): never cached, neither by the browser nor by a proxy.
    add_header Cache-Control "no-store" always;
    limit_conn per_ip_dev 1000;
    proxy_pass http://node:4201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
    proxy_hide_header Cache-Control;
}
