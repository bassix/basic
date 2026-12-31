# Development only: the Angular dev server (Vite) loads its pre-bundled dependencies from
# /@fs/app/.angular/cache/<version>/<project>/vite/deps/<file>. The path has a dot segment, which the dotfile rule in
# default.conf denies, so this location is included before that rule (first matching regex location wins).
# It stays narrow on purpose: only files directly in the Angular dependency cache, and no other /@fs/, /@vite/ or /@id/
# path. The pattern is a positive allowlist. nginx matches the decoded and normalized $uri (%XX decoded, `..` and `//`
# resolved), but proxy_pass without a URI part would forward the raw request target, where backslashes, %XX escapes and
# `x/..` sequences survive and Vite treats them differently. Two guards close that gap: the `if` rejects any raw target
# whose path has a backslash, a percent sign, `//` or a `.` / `..` segment (the same pattern as public-static.inc), and
# `rewrite ^ $uri break;` makes proxy_pass forward the normalized path (the query string is kept). The pattern excludes
# every character that could still make Vite normalize differently: no slash inside the file name, no dot or other
# special character at the start of a segment, so no `..` or dot segment. Traversal into a sibling such as deps_ssr or
# out of the cache cannot match.
location ~ ^/@fs/app/\.angular/cache/[0-9][0-9A-Za-z.-]*/[A-Za-z0-9_-]+/vite/deps/[A-Za-z0-9_@-][A-Za-z0-9_@.-]*$ {
    limit_except GET HEAD {
        deny all;
    }
    if ($request_uri ~ "^[^?]*(?:[%\x5c]|//|/\.\.?(?:/|\?|$))") {
        return 404;
    }
    rewrite ^ $uri break;
    # Like location / (ssr-upgrade-dev.inc): the dev server needs many parallel requests; replaces the server-level 20 here only.
    limit_conn per_ip_dev 1000;
    proxy_pass http://node:4000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header X-Forwarded-For $client_addr;
    proxy_set_header X-Forwarded-Proto $forwarded_proto;
    proxy_set_header X-Forwarded-Host $forwarded_host;
    proxy_set_header X-Forwarded-Port $forwarded_port;
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header Forwarded "";
}
