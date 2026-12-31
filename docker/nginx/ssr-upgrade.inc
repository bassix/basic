# Production: the SSR server needs no WebSocket upgrade. Both headers are cleared explicitly, so neither a client's Upgrade
# or Connection value nor nginx's default "Connection: close" reaches the upstream. The development overlay mounts
# ssr-upgrade-dev.inc over this file (docker-compose.nginx.dev.yml).
proxy_set_header Upgrade "";
proxy_set_header Connection "";
