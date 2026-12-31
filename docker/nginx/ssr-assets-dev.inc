# Development: nothing here, deliberately. The Angular dev server serves its hashed chunk, style and font names itself and the
# development nginx image has no browser build on disk, so they go through the catch-all of public-ssr.inc to the dev server. The
# overlay mounts this file over ssr-assets.inc (docker-compose.nginx.dev.yml); bin/tests/nginx-edge.test.sh keeps it free of
# directives.
