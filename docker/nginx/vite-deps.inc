# Production: nothing here, deliberately. Production serves no Angular dev server, so no Vite dependency files are
# proxied, and the dotfile rule in default.conf (`location ~ /\.`) stays absolute. The development overlay mounts
# vite-deps-dev.inc over this file (docker-compose.nginx.dev.yml); bin/tests/nginx-edge.test.sh keeps this file free of
# directives.
