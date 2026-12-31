#!/bin/bash
# Resolved configuration and confinement checks of the Compose stack.
# No daemon, pulls or application skeleton required; real environment files are never loaded.
set -u
. "$(dirname "$0")/lib.sh"
if ! docker compose version >/dev/null 2>&1; then
  echo 'SKIP compose-stack: Docker Compose v2 is not installed'
  exit 0
fi
unset test_redirect test_origin
config_env="$T_DIR/compose.env"
# The baseline is an installation without persona mailboxes (an existing .env after --sync, every CD host); the persona
# section below opts in explicitly (#1668).
sed -E 's/^(APP_SECRET|SETUP_TOKEN|SECRETS_KEY|DB_PASSWORD|DB_ROOT_PASSWORD|PG_PASSWORD)=$/\1=config-placeholder/; s/^MAIL_PERSONAS=.*/MAIL_PERSONAS=0/' "$T_ROOT/.env.dist" > "$config_env"
# A clean environment prevents caller variables from changing the stack or masking mandatory values.
config() {
  local files f selected_mode=prod next_mode=0
  for f in "$@"; do
    if [ "$next_mode" = 1 ]; then selected_mode=$f; break; fi
    [ "$f" != --mode ] || next_mode=1
  done
  files=$(env -i PATH="$PATH" "$T_ROOT/bin/docker-list.sh" --env-file "$config_env" "$@" --files) || return $?
  set -- --env-file "$config_env"
  while IFS= read -r f; do set -- "$@" -f "$T_ROOT/$f"; done <<< "$files"
  env -i PATH="$PATH" DOCKER_MODE="$selected_mode" ${APP_VERSION:+APP_VERSION="$APP_VERSION"} ${APP_COMMIT+APP_COMMIT="$APP_COMMIT"} \
    ${test_redirect+NGINX_HTTP_REDIRECT="$test_redirect"} ${test_origin+APP_PUBLIC_BASE_URL="$test_origin"} \
    docker compose "$@" config --format json
}
for mode in prod staging dev minimal; do
  for db in mariadb postgres sqlite; do
    run config --mode "$mode" --db "$db" --with-tools
    assert_rc 0 "Compose resolves $mode/$db with tools"
    [ "$T_RC" = 0 ] || continue
    cp "$T_OUT" "$T_DIR/resolved.json"
    run jq -e 'all(.services[]; .healthcheck.test != null and .restart == "unless-stopped" and .logging.driver == "json-file" and .logging.options == {"max-size":"10m","max-file":"5"})' "$T_DIR/resolved.json"
    assert_rc 0 'every service has a healthcheck, restart policy and bounded logs'
    # BusyBox wget starts the helper ssl_client for https:// and exits without waiting for it; the orphan goes to PID 1 and
    # stays a zombie unless PID 1 reaps (Caddy does not): 7,579 of them filled the 128 MiB limit after a day (#1904).
    run jq -e 'all(.services[]; ((.healthcheck.test | tostring | test("https://")) | not) or .init == true)' "$T_DIR/resolved.json"
    assert_rc 0 "$mode/$db: a service whose health check calls https:// runs with an init process that reaps its orphans"
  done
done
# DOCKER_MODE=staging sends only into smtp4dev, whatever .env holds (R-95-54); prod keeps the DSN of .env.
saved_env="$config_env"
config_env="$T_DIR/real-mail.env"
sed -E 's#^MAILER_DSN=.*#MAILER_DSN=smtps://user:canary-password@mail.example.org:465#' "$saved_env" > "$config_env"
config --mode staging > "$T_DIR/staging-mail.json"
run jq -e '.services.php.environment.MAILER_DSN == "smtp://mailer:1025" and .services.worker.environment.MAILER_DSN == "smtp://mailer:1025" and (.services | has("mailer"))' "$T_DIR/staging-mail.json"
assert_rc 0 'staging forces MAILER_DSN=smtp://mailer:1025 for php and worker although .env names a real server'
run jq -e 'all(.services | .php, .worker; .environment.DOCKER_MODE == "staging" and .environment.MAIL_SINK_DSN == "smtp://mailer:1025")' "$T_DIR/staging-mail.json"
assert_rc 0 'staging mode and dedicated sink reach both PHP and worker'
run jq -e '.services.mailer.environment.ServerOptions__Users__0__Username == "dev" and .services.mailer.environment.ServerOptions__Users__0__DefaultMailbox == "Default" and ([.services.mailer.environment | keys[] | select(startswith("ServerOptions__Mailboxes__"))] | length == 0) and any(.services.mailer.ports[]; .target == 1143 and .host_ip == "127.0.0.1")' "$T_DIR/staging-mail.json"
assert_rc 0 'staging has the configured IMAP mailbox and a loopback-only client port'
config --mode prod > "$T_DIR/prod-mail.json"
run jq -e '.services.php.environment.MAILER_DSN == "smtps://user:canary-password@mail.example.org:465" and .services.worker.environment.MAILER_DSN == .services.php.environment.MAILER_DSN and (.services | has("mailer") | not)' "$T_DIR/prod-mail.json"
assert_rc 0 'prod takes MAILER_DSN from .env and has no mail sink'
# An empty or missing DSN must not stop staging from resolving to the sink; prod leaves the refusal to the worker's
# app:mail:check at start (php-entrypoint.test.sh).
for variant in 's#^MAILER_DSN=.*#MAILER_DSN=#' '/^MAILER_DSN=/d'; do
  sed -E "$variant" "$saved_env" > "$config_env"
  run config --mode staging
  assert_rc 0 "staging resolves with the .env line '$variant' applied"
  cp "$T_OUT" "$T_DIR/staging-variant.json"
  run jq -e '.services.php.environment.MAILER_DSN == "smtp://mailer:1025" and .services.worker.environment.MAILER_DSN == "smtp://mailer:1025"' "$T_DIR/staging-variant.json"
  assert_rc 0 "staging forces the sink with the .env line '$variant' applied"
done
config_env="$saved_env"
# Persona mailboxes (#1668): MAIL_PERSONAS=1 authenticates the sink of dev and staging; every login and password comes
# from .env interpolation, php and worker send with the Admin login and admit exactly this sink and the three identities.
config_env="$T_DIR/persona.env"
sed -E 's#^MAIL_PERSONAS=.*#MAIL_PERSONAS=1#; s#^MAIL_PERSONA_ADMIN=.*#MAIL_PERSONA_ADMIN=qa-admin-x@example.invalid#; s#^MAIL_PERSONA_EDITORIAL=.*#MAIL_PERSONA_EDITORIAL=qa-editorial-x@example.invalid#; s#^MAIL_PERSONA_CONTACT=.*#MAIL_PERSONA_CONTACT=qa-contact-x@example.invalid#; s#^MAIL_PERSONA_ADMIN_PASSWORD=.*#MAIL_PERSONA_ADMIN_PASSWORD=canary-admin-mailbox-0001#; s#^MAIL_PERSONA_EDITORIAL_PASSWORD=.*#MAIL_PERSONA_EDITORIAL_PASSWORD=canary-editorial-mailbox-02#; s#^MAIL_PERSONA_CONTACT_PASSWORD=.*#MAIL_PERSONA_CONTACT_PASSWORD=canary-contact-mailbox-003#' "$saved_env" > "$config_env"
for mode in dev staging; do
  run config --mode "$mode"
  assert_rc 0 "persona mailboxes resolve in $mode"
  cp "$T_OUT" "$T_DIR/persona-$mode.json"
  run jq -e '.services.mailer.environment | .ServerOptions__AuthenticationRequired == "true" and .ServerOptions__SmtpAllowAnyCredentials == "false" and .ServerOptions__DeliverMessagesToUsersDefaultMailbox == "false" and .ServerOptions__LockSettings == "true" and .ServerOptions__Users__0__Username == "qa-admin-x@example.invalid" and .ServerOptions__Users__0__DefaultMailbox == "Default" and .ServerOptions__Users__1__Username == "qa-editorial-x@example.invalid" and .ServerOptions__Users__1__DefaultMailbox == "Editorial" and .ServerOptions__Users__2__Username == "qa-contact-x@example.invalid" and .ServerOptions__Users__2__DefaultMailbox == "Contact" and .ServerOptions__Mailboxes__0__Name == "Editorial" and .ServerOptions__Mailboxes__0__Recipients == "qa-editorial-x@example.invalid" and .ServerOptions__Mailboxes__1__Name == "Contact" and .ServerOptions__Mailboxes__1__Recipients == "qa-contact-x@example.invalid" and ([to_entries[] | select(.key | test("^ServerOptions__Mailboxes__[0-9]+__Name$")) | .value] | index("Default") == null)' "$T_DIR/persona-$mode.json"
  assert_rc 0 "$mode: the sink requires authentication, has three logins, two routed mailboxes and the Admin catch-all"
  run jq -e 'all(.services | .php, .worker; .environment | .MAIL_SINK_DSN == "smtp://qa-admin-x@example.invalid:canary-admin-mailbox-0001@mailer:1025" and .MAILER_DSN == .MAIL_SINK_DSN and .MAIL_TEST_SMTP_HOST == "mailer" and .MAIL_TEST_SMTP_PORT == "1025" and .MAIL_TEST_SMTP_ENCRYPTION == "none" and .MAIL_TEST_SMTP_USERS == "qa-admin-x@example.invalid,qa-editorial-x@example.invalid,qa-contact-x@example.invalid" and .MAIL_TEST_IMAP_USERS == .MAIL_TEST_SMTP_USERS and .MAIL_TEST_IMAP_HOST == "mailer" and .MAIL_TEST_IMAP_PORT == "1143" and .MAIL_TEST_IMAP_USER == "qa-admin-x@example.invalid")' "$T_DIR/persona-$mode.json"
  assert_rc 0 "$mode: php and worker share the authenticated sink DSN and the bounds"
  run jq -e '[.services.php.environment, .services.worker.environment | tostring] | all(contains("canary-editorial-mailbox-02") or contains("canary-contact-mailbox-003") | not)' "$T_DIR/persona-$mode.json"
  assert_rc 0 "$mode: only the mailer receives the Editorial and Contact passwords"
  run jq -e 'all(.services.mailer.ports[]; .host_ip == "127.0.0.1" or .host_ip == null or (.target == 8025))' "$T_DIR/persona-$mode.json"
  assert_rc 0 "$mode: the persona overlay publishes no new port"
done
run jq -e '(.services.mailer.ports | length) == 2 and any(.services.mailer.ports[]; .target == 1143 and .host_ip == "127.0.0.1") and all(.services.mailer.ports[]; .target != 1025)' "$T_DIR/persona-staging.json"
assert_rc 0 'staging keeps SMTP internal and IMAP on loopback with personas'
sed -E 's#^MAIL_PERSONA_ADMIN_PASSWORD=.*#MAIL_PERSONA_ADMIN_PASSWORD=#' "$config_env" > "$T_DIR/persona-missing.env"
config_env="$T_DIR/persona-missing.env"
run config --mode dev
assert_rc 1 'an opted-in installation without its mailbox password refuses to start instead of falling back'
assert_contains "$T_ERR" 'MAIL_PERSONAS=1 needs MAIL_PERSONA_ADMIN_PASSWORD' 'the missing value is named, never a credential'
config_env="$saved_env"
run grep -nE '(PASSWORD|_DSN)[A-Za-z_]*:[[:space:]]*["'"'"']?[^$[:space:]]+@' "$T_ROOT"/docker-compose.mailer.personas.yml
assert_rc 1 'the persona overlay holds no literal credential'
config --mode dev > "$T_DIR/dev.json"
run jq -e '.services.php.environment.APP_COMMIT == null and all(.services.php.volumes[]; (.target | contains(".git") | not))' "$T_DIR/dev.json"
assert_rc 0 'direct Compose leaves an unset commit to the application fallback without mounting Git metadata'
APP_COMMIT=012345abcdef config --mode dev > "$T_DIR/dev-commit.json"
run jq -e '.services.php.environment.APP_COMMIT == "012345abcdef"' "$T_DIR/dev-commit.json"
assert_rc 0 'the checkout commit supplied at startup reaches the development PHP runtime'
APP_COMMIT='' config --mode dev > "$T_DIR/dev-empty-commit.json"
run jq -e '.services.php.environment.APP_COMMIT == ""' "$T_DIR/dev-empty-commit.json"
assert_rc 0 'direct Compose preserves an explicitly empty commit; the supported startup wrapper always exports HEAD or dev'
run jq -e 'all(.services | .php, .worker; any(.volumes[]; .type == "bind" and (.source | endswith("/fixtures")) and .target == "/var/www/html/fixtures" and .read_only and .bind.create_host_path != true))' "$T_DIR/dev.json"
assert_rc 0 'php and worker read the demo fixtures through a read-only development bind mount'
run jq -e --arg content "$T_ROOT/content" '
  all(.services | .php, .worker, .["media-worker"];
    any(.volumes[]; .type == "bind" and .source == $content and .target == "/var/www/html/content"
      and .read_only == true and .bind.create_host_path != true))
' "$T_DIR/dev.json"
assert_rc 0 'PHP and both workers can read project privacy fragments when compiling the development container'
run jq -e '.services.mcr.environment.MCR_QA_LOCAL_DOCKER == "1" and .services.mcr.environment.MCR_QA_PROXY_BIND == "127.0.0.1" and .services.mcr.environment.MCR_QA_NGINX_BIND == "127.0.0.1"' "$T_DIR/dev.json"
assert_rc 0 'local Docker QA capability is explicit and both edge bindings default to loopback'
run jq -e '.services.worker.command == ["php","bin/console","messenger:consume","async","scheduler_default","--time-limit=3600","--memory-limit=256M"] and .services.worker.environment.APP_ENV == "dev" and .services.worker.environment.MAIL_CLAIM_TIMEOUT == "600" and .services.php.environment.MAIL_CLAIM_TIMEOUT == "600"' "$T_DIR/dev.json"
assert_rc 0 'the development worker consumes async and scheduler_default like production; php and worker receive the claim timeout'
config --mode prod > "$T_DIR/prod.json"
run jq -e '.services | .nginx.environment.APP_PUBLIC_BASE_URL == .php.environment.APP_PUBLIC_BASE_URL and .nginx.environment.NGINX_HTTP_REDIRECT == "auto" and [.nginx.ports[].target] == [8088]' "$T_DIR/prod.json"
assert_rc 0 'production publishes only 8088 and gives PHP and nginx the same origin'
test_redirect=off config --mode staging > "$T_DIR/redirect.json"
run jq -e '.services.nginx.environment.NGINX_HTTP_REDIRECT == "off"' "$T_DIR/redirect.json"
assert_rc 0 'exported off wins over file auto'
sed 's/^NGINX_HTTP_REDIRECT=.*/NGINX_HTTP_REDIRECT=off/' "$config_env" > "$T_DIR/off.env"
config_env="$T_DIR/off.env" config --mode prod > "$T_DIR/redirect.json"
run jq -e '.services.nginx.environment.NGINX_HTTP_REDIRECT == "off"' "$T_DIR/redirect.json"
assert_rc 0 'unset switch takes file off'
config_env="$T_DIR/off.env" test_redirect='' config --mode prod > "$T_DIR/redirect.json"
run jq -e '.services.nginx.environment.NGINX_HTTP_REDIRECT == "auto"' "$T_DIR/redirect.json"
assert_rc 0 'empty exported switch masks file off and selects auto'
test_origin='' run config --mode prod
assert_contains "$T_ERR" APP_PUBLIC_BASE_URL 'empty exported origin masks the file and fails Compose'
for resolved in "$T_DIR/prod.json" "$T_DIR/dev.json"; do
  run jq -e '.services["media-worker"] | any(.volumes[]; .type == "volume" and .source == "media_worker_logs" and .target == "/var/www/html/backend/var/log") and all(.volumes[]; .source != "logs") and all(.tmpfs[]; (startswith("/var/www/html/backend/var/log:") | not)) and .networks == {"media-internal": null} and .environment.MAILER_DSN == "null://null" and .read_only and .cap_drop == ["ALL"]' "$resolved"
  assert_rc 0 'media worker persists diagnostics without shared audit logs, log tmpfs or weakened confinement'
  run jq -e 'all(.services | to_entries[]; .key == "media-worker" or all(.value.volumes[]?; .source != "media_worker_logs"))' "$resolved"
  assert_rc 0 'only the media worker mounts its diagnostics volume'
done
# Outer TLS proxy wiring (#1201): the origin list reaches php in every mode (empty by default, the dev overlay keeps its own
# origins and appends the .env value), Caddy takes the proxies and the noindex switch from .env (noindex off by default).
run jq -e '.services.php.environment.APP_TRUSTED_ORIGINS == "" and .services.caddy.environment.CADDY_TRUSTED_PROXIES == "" and .services.caddy.environment.ROBOTS_NOINDEX == "0"' "$T_DIR/prod.json"
assert_rc 0 'production passes an empty origin list and trusts no proxy and sends no noindex by default'
run jq -e '.services.caddy.environment.HSTS_POLICY == "off"' "$T_DIR/prod.json"
assert_rc 0 'without the start scripts Caddy sends no Strict-Transport-Security (they derive the policy from the mode)'
config --mode staging > "$T_DIR/staging-edge.json"
run jq -e '.services.php.environment.APP_TRUSTED_ORIGINS == ""' "$T_DIR/staging-edge.json"
assert_rc 0 'staging passes APP_TRUSTED_ORIGINS too'
run jq -e '.services.php.environment.APP_TRUSTED_ORIGINS == "http://localhost:10200,http://localhost:10243,"' "$T_DIR/dev.json"
assert_rc 0 'the dev overlay keeps its own origins when .env adds none'
edge_env="$config_env"; config_env="$T_DIR/proxy.env"
sed -E \
  -e 's#^APP_TRUSTED_ORIGINS=.*#APP_TRUSTED_ORIGINS=https://lan.example:10210#' \
  -e 's#^CADDY_TRUSTED_PROXIES=.*#CADDY_TRUSTED_PROXIES=192.0.2.1 10.0.0.0/8#' \
  -e 's#^ROBOTS_NOINDEX=.*#ROBOTS_NOINDEX=1#' "$edge_env" > "$config_env"
config --mode prod > "$T_DIR/proxy-prod.json"
run jq -e '
  .services.php.environment.APP_TRUSTED_ORIGINS == "https://lan.example:10210"
  and .services.caddy.environment.CADDY_TRUSTED_PROXIES == "192.0.2.1 10.0.0.0/8"
  and .services.caddy.environment.ROBOTS_NOINDEX == "1"
' "$T_DIR/proxy-prod.json"
assert_rc 0 'values of .env reach php and Caddy in production'
config --mode dev > "$T_DIR/proxy-dev.json"
run jq -e '.services.php.environment.APP_TRUSTED_ORIGINS == "http://localhost:10200,http://localhost:10243,https://lan.example:10210"' "$T_DIR/proxy-dev.json"
assert_rc 0 'the dev overlay appends the .env origins to its own'
config_env="$edge_env"
run jq -e '.services.worker.command == ["php","bin/console","messenger:consume","async","scheduler_default","--time-limit=3600","--memory-limit=256M"] and (.services.worker.environment | has("MAIL_BOUNCE_ADDRESS") and has("MAIL_PUBLIC_REPLY_ADDRESS"))' "$T_DIR/prod.json"
assert_rc 0 'the production worker consumes async and scheduler_default and receives the optional address roles'
run jq -e '.services.node | .command == ["start-dev"] and .environment.SSR_PORT == "4000" and (.environment.NG_ALLOWED_HOSTS | contains("127.0.0.1")) and any(.volumes[]; .source == "yarn_cache" and .target == "/var/cache/yarn")' "$T_DIR/dev.json"
assert_rc 0 'development selects the compatible launcher, SSR port and writable Yarn cache'
run jq -e '.services.node | .environment.NG_TRUST_PROXY_HEADERS == ""' "$T_DIR/dev.json"
assert_rc 0 'development trusts no forwarded headers on the published SSR port'
run jq -e '.services.node | .tmpfs == ["/tmp:size=64m"] and .environment.PORT == ""' "$T_DIR/dev.json"
assert_rc 0 'development keeps bounded tmpfs and Angular can select separate server ports'
run jq -e '[.services | to_entries[] | select(.key | IN("php","worker","node","nginx","caddy","mariadb","postgres","mailer")) | .value] | all(.[]; .read_only and (.cap_drop | index("ALL")) != null and (.security_opt | index("no-new-privileges:true")) != null)' "$T_DIR/dev.json"
assert_rc 0 'core services have read-only roots and capability confinement'
run jq -e '.services.node | .deploy.resources.limits.memory == "10737418240" and .init == true and .healthcheck.test == ["CMD","healthcheck-dev"]' "$T_DIR/dev.json"
assert_rc 0 'the node dev container has 10 GiB, reaps orphaned helpers and checks both dev servers'
run jq -e '.services.node.environment | .DEV_PUBLIC_HEAP_MB == "2560" and .DEV_ADMIN_HEAP_MB == "2048"' "$T_DIR/dev.json"
assert_rc 0 'the heap caps of the dev servers reach the launcher from Compose (.env override)'
assert_contains "$T_ROOT/docker/node/start-dev.sh" 'NG_BUILD_PARALLEL_TS="${NG_BUILD_PARALLEL_TS:-0}"' 'the launcher keeps the TypeScript compilation in one thread'
assert_contains "$T_ROOT/docker/node/start-dev.sh" 'NG_BUILD_MAX_WORKERS="${NG_BUILD_MAX_WORKERS:-2}"' 'the launcher caps the build workers per dev server'
assert_contains "$T_ROOT/docker/node/Dockerfile" 'docker/node/start-dev-supervisor.mjs /usr/local/bin/start-dev-supervisor.mjs' 'the dev image ships the watcher supervisor'
assert_contains "$T_ROOT/docker/node/Dockerfile" 'docker/node/healthcheck-dev.sh /usr/local/bin/healthcheck-dev' 'the dev image ships the dev health check'
run jq -e '.services.caddy | .environment.CADDY_PORT == "10210" and .depends_on.nginx.condition == "service_healthy" and .deploy.resources.limits.memory == "134217728" and (.networks | keys) == ["edge","mcr-probe"] and .networks.edge.ipv4_address == "172.30.250.2" and .networks["mcr-probe"].ipv4_address == null and any(.volumes[]; .source == "caddy_data" and .target == "/data") and any(.volumes[]; .target == "/etc/caddy/Caddyfile" and .read_only) and (.tmpfs | length) == 2 and (.healthcheck.test[1] | contains("https://127.0.0.1:8443/nginx-health"))' "$T_DIR/dev.json"
assert_rc 0 'Caddy persists its CA, bounds memory, checks TLS through nginx, holds its fixed edge address and joins the dev-only probe network without one'
run jq -e '.services.caddy | .init == true and .deploy.resources.limits.memory == "134217728"' "$T_DIR/dev.json"
assert_rc 0 'Caddy runs with an init process that reaps the orphaned TLS helper of its health check, at the unchanged 128 MiB limit (#1904)'
for file in docker-compose.node.yml docker/node/healthcheck-dev.sh docker/node/Dockerfile; do
  assert_contains "$T_ROOT/$file" '/healthz' "$file: the health check of node asks /healthz"
  assert_not_contains "$T_ROOT/$file" 'SSR_PORT}/en' "$file: the health check of node renders no page, the page needs nginx, which waits for node"
done
run jq -e '.services.php.environment.TRUSTED_PROXIES == "REMOTE_ADDR"' "$T_DIR/dev.json"
assert_rc 0 'php trusts its only peer nginx by default although .env.dist leaves TRUSTED_PROXIES empty'
run jq -e '(.networks.edge.ipam.config | map(.subnet)) == ["172.30.250.0/29"] and (.services.nginx.networks.edge.ipv4_address == "172.30.250.3") and ([.services[] | select(.networks != null and (.networks | has("edge"))) | .container_name | sub("^[^_]*_"; "")] | sort) == ["caddy","nginx"]' "$T_DIR/dev.json"
assert_rc 0 'only Caddy and nginx share the edge network, which has a fixed /29 subnet'
run jq -e '.services.nginx.environment.EDGE_CADDY_ADDR == "172.30.250.2"' "$T_DIR/dev.json"
assert_rc 0 'nginx receives Caddy'"'"'s address for its trust block (defaults unchanged)'
# The control room probes the advertised routes through Caddy over the dev-only side network mcr-probe, which holds
# exactly Caddy and the control room without fixed addresses; the edge stays Caddy and nginx, also with tools (#441).
config --mode dev --with-tools > "$T_DIR/dev-tools.json"
for resolved in dev.json dev-tools.json; do
  run jq -e '([.services[] | select(.networks != null and (.networks | has("edge"))) | .container_name | sub("^[^_]*_"; "")] | sort) == ["caddy","nginx"]' "$T_DIR/$resolved"
  assert_rc 0 "$resolved: the edge network holds only Caddy and nginx"
  run jq -e '(.services.mcr.environment.MCR_PROBE_MODE == "docker") and (.services.mcr.environment.MCR_PROBE_HOST == "host.docker.internal") and (if (.services.mcr.extra_hosts | type) == "object" then .services.mcr.extra_hosts["host.docker.internal"] == "host-gateway" else any(.services.mcr.extra_hosts[]?; . == "host.docker.internal=host-gateway" or . == "host.docker.internal:host-gateway") end)' "$T_DIR/$resolved"
  assert_rc 0 "$resolved: MCR uses Docker probe mode and resolves host.docker.internal to the host gateway"
  run jq -e '(.networks | has("mcr-probe")) and .networks["mcr-probe"].internal == true and ([.services[] | select(.networks != null and (.networks | has("mcr-probe"))) | .container_name | sub("^[^_]*_"; "")] | sort) == ["caddy","mcr"] and (.services.mcr.networks["mcr-probe"].ipv4_address == null) and (.services.nginx.environment.EDGE_CADDY_ADDR == "172.30.250.2")' "$T_DIR/$resolved"
  assert_rc 0 "$resolved: mcr-probe is internal, holds exactly Caddy and the control room without fixed addresses, nginx still trusts Caddy only"
done
run config --mode prod
cp "$T_OUT" "$T_DIR/prod.json"
run jq -e '((.networks | has("mcr-probe")) | not) and (.services.caddy.networks | keys) == ["edge"]' "$T_DIR/prod.json"
assert_rc 0 'production has no mcr-probe network and Caddy sits only on the edge'
for mode in prod staging; do
  config --mode "$mode" > "$T_DIR/mcr-$mode.json"
  run jq -e '(.services | has("mcr") | not)' "$T_DIR/mcr-$mode.json"
  assert_rc 0 "$mode does not include the development MCR service"
done
# A second stack on one host needs another edge block; all three values must follow EDGE_* (network, addresses, nginx trust).
saved_env="$config_env"
config_env="$T_DIR/edge.env"
sed -E 's#^EDGE_SUBNET=.*#EDGE_SUBNET=172.30.251.0/29#; s#^EDGE_CADDY_ADDR=.*#EDGE_CADDY_ADDR=172.30.251.2#; s#^EDGE_NGINX_ADDR=.*#EDGE_NGINX_ADDR=172.30.251.3#' "$saved_env" > "$config_env"
config --mode dev > "$T_DIR/edge.json"
run jq -e '(.networks.edge.ipam.config | map(.subnet)) == ["172.30.251.0/29"] and .services.caddy.networks.edge.ipv4_address == "172.30.251.2" and .services.nginx.networks.edge.ipv4_address == "172.30.251.3" and .services.nginx.environment.EDGE_CADDY_ADDR == "172.30.251.2"' "$T_DIR/edge.json"
assert_rc 0 'an EDGE_* override moves the subnet, both addresses and the nginx trust'
config_env="$saved_env"
run jq -e '.services.nginx | all(.ports[]; .target == 8088) and .environment.NGINX_HTTP_REDIRECT == "off"' "$T_DIR/dev.json"
assert_rc 0 'the nginx proxy listener is never published'
config --mode prod --without caddy > "$T_DIR/without.json"
run jq -e '.services.php | ((.build.args // {}) | has("APP_VERSION") or has("APP_COMMIT") | not) and (.environment.APP_VERSION // "unset") == "unset" and (.environment | has("APP_COMMIT") | not)' "$T_DIR/without.json"
assert_rc 0 'without deploy values the PHP build keeps the Dockerfile defaults and the runtime version is left to the image default'
# The deploy script exports the values: only the commit is a build arg (baked into the image), the version is runtime environment.
APP_VERSION=0.1.0 APP_COMMIT=012345abcdef config --mode prod > "$T_DIR/version.json"
run jq -e '.services.php.build.args == {"APP_COMMIT":"012345abcdef"} and .services.php.environment.APP_VERSION == "0.1.0" and .services.worker.environment.APP_VERSION == "0.1.0"' "$T_DIR/version.json"
assert_rc 0 'PHP build receives only the commit; php and worker receive the version at runtime'
for file in dev without; do
  run jq -e '.services.php | .environment.APP_NAME == (.container_name | rtrimstr("_php"))' "$T_DIR/$file.json"
  assert_rc 0 "the php container knows the project name, so a runtime backup is named <APP_NAME>-backup-* ($file configuration, #1094)"
done
run jq -e '.services | has("caddy") | not' "$T_DIR/without.json"
assert_rc 0 'resolved configuration can omit Caddy'
run jq -e '.services.node | .environment.NG_TRUST_PROXY_HEADERS == "x-forwarded-proto,x-forwarded-host,x-forwarded-port" and (.ports // []) == []' "$T_DIR/without.json"
assert_rc 0 'production trusts the forwarded headers of nginx on an unpublished SSR port'
run jq -e 'all(.services[].ports[]?; .host_ip == "127.0.0.1")' "$T_DIR/dev.json"
assert_rc 0 'all development ports bind only to loopback'
run jq -e '[.services[].ports[]?.published] | sort == (["10200","10210","10225","10226","10227","10240","10242","10243","10260","10261","10290"] | sort)' "$T_DIR/dev.json"
assert_rc 0 'development ports match the project scheme'
run jq -e '.services.node.ports | any(.[]; .published == "10242" and .target == 4000)' "$T_DIR/dev.json"
assert_rc 0 'public host port reaches the SSR watcher used by nginx'
run jq -e 'all(.services | .php, .worker; any(.volumes[]; .source == "media" and .target == "/var/www/html/backend/var/media")) and all(.services.nginx.volumes[]; .source != "media" and (.target | startswith("/var/www/html/backend/var/media") | not))' "$T_DIR/dev.json"
assert_rc 0 'only PHP and worker mount media; nginx cannot bypass authorized streamed delivery'
run jq -e '
  all(.services | .php, .worker, .["media-worker"];
    .environment.MEDIA_LOCK_DIR == "/var/www/html/backend/var/media-locks"
    and any(.volumes[];
      .type == "volume" and .source == "media_locks"
      and .target == "/var/www/html/backend/var/media-locks"))
  and .volumes.media_locks.driver_opts == null
' "$T_DIR/dev.json"
assert_rc 0 'dev writers share a Linux lock volume separate from uploaded media'
run jq -e '
  all(.services | .php, .worker, .["media-worker"];
    .environment.MEDIA_LOCK_DIR == ""
    and all(.volumes[]; .source != "media_locks"))
' "$T_DIR/prod.json"
assert_rc 0 'production retains its media-volume lock location'
for file in dev without; do
  run jq -e 'all(.services.nginx.ports[]?; .target != 8081 and .target != 8082) and (.services.node.environment | .SSR_MEDIA_BASE_URL == "http://nginx:8082" and .SSR_API_BASE_URL == "http://nginx:8081")' "$T_DIR/$file.json"
  assert_rc 0 "node reaches authorized media only through the unpublished media listener and the API only through the allowlisted one ($file configuration, #864)"
done
run jq -e '.volumes.media.driver_opts.o == "bind,noexec,nosuid"' "$T_DIR/dev.json"
assert_rc 0 'persistent media requests noexec/nosuid driver flags'
assert_contains "$T_ROOT/docker-compose.yaml" '  media-internal:' 'future media network is declared'
assert_contains "$T_ROOT/docker-compose.yaml" '    internal: true' 'future media network is isolated'
run jq -e '[.services[] | .image | select(startswith("basic/") | not)] | all(.[]; test("@sha256:[0-9a-f]{64}$"))' "$T_DIR/dev.json"
assert_rc 0 'every external service image carries a digest'
run bash -c 'grep -hE "^FROM |^COPY --from=" "$1"/docker/*/Dockerfile | grep -vE "^FROM [a-z-]+( AS .*)?$" | grep -E "^FROM [^ ]*:|^COPY --from=[^ ]*:" | grep -vE "@sha256:[0-9a-f]{64}"' _ "$T_ROOT"
assert_rc 1 'every Dockerfile base image and COPY --from image carries a digest'
for key in HTTP_X_FORWARDED_FOR HTTP_X_FORWARDED_HOST HTTP_X_FORWARDED_PORT HTTP_X_FORWARDED_PREFIX HTTP_FORWARDED HTTP_X_REQUEST_ID; do
  assert_contains "$T_ROOT/docker/nginx/fastcgi-php.inc" "fastcgi_param $key" "nginx replaces client-supplied $key for PHP"
done
# The forwarding map must accept client-supplied scheme/port only on the unpublished listener 8080.
assert_contains "$T_ROOT/docker/nginx/default.conf" 'listen 8080;' 'nginx has the internal proxy listener'
assert_contains "$T_ROOT/docker/nginx/default.conf" '~^8080:(https|http)$ $http_x_forwarded_proto;' 'forwarded scheme is accepted only on 8080 and only http/https'
assert_contains "$T_ROOT/docker/nginx/default.conf" '~^8080:[0-9]+$ $http_x_forwarded_port;' 'forwarded port is accepted only on 8080 and only digits'
assert_contains "$T_ROOT/docker/nginx/default.conf" '"~:(?<port>[0-9]{1,5})$" $port;' 'a direct request forwards the port of its Host header (published port, same-origin CSRF)'
run bash -c 'test -z "$(grep -L "X-Forwarded-Prefix \"\"" "$1"/docker/nginx/public-ssr.inc "$1"/docker/nginx/public-static.inc "$1"/docker/nginx/admin-dev.inc)"' _ "$T_ROOT"
assert_rc 0 'proxied locations clear X-Forwarded-Prefix'
assert_contains "$T_ROOT/docker/nginx/default.conf" '$log_path' 'access log uses the query-free original path'
# Static admin (R-95-33): a nonce CSP without unsafe-inline, the request id in header and page, index.html never cached.
assert_contains "$T_ROOT/docker/nginx/admin-index.inc" "sub_filter '__CSP_NONCE__' \$request_id;" 'admin index gets the request id as nonce'
assert_contains "$T_ROOT/docker/nginx/admin-index.inc" 'include /tmp/admin-csp.inc;' 'admin CSP header is generated at start (entrypoint-public-csp.sh, tested in nginx-edge.test.sh)'
assert_contains "$T_ROOT/docker/nginx/admin-index.inc" 'add_header Cache-Control "no-store" always;' 'admin index.html is not cached'
run bash -c 'test "$(grep -c "include /etc/nginx/conf.d/admin-index.inc;" "$1/docker/nginx/admin-static.inc")" = 2' _ "$T_ROOT"
assert_rc 0 'both locations that serve the admin index.html (deep links, token links) apply the CSP'
# WebSocket upgrade only in development (#59): the resolved nginx mounts the development variant over the production include.
run jq -e '.services.nginx.volumes | any(.[]; .target == "/etc/nginx/conf.d/ssr-upgrade.inc" and (.source | endswith("/docker/nginx/ssr-upgrade-dev.inc")) and .read_only)' "$T_DIR/dev.json"
assert_rc 0 'development mounts the Upgrade/Connection include for hot reload'
for mode in prod staging; do
  config --mode "$mode" > "$T_DIR/upgrade-$mode.json"
  run jq -e '.services.nginx.volumes // [] | any(.[]; (.target | test("ssr-upgrade")) or (.source | test("ssr-upgrade"))) | not' "$T_DIR/upgrade-$mode.json"
  assert_rc 0 "$mode keeps the image's empty upgrade include (no Upgrade to the SSR upstream)"
done
# The control room lists the stack's ports and addresses, so it receives the same variables as the services it lists;
# an overridden port reaches the tiles together with the published port (#441).
config_env="$T_DIR/mcr-ports.env"
sed -E 's/^CADDY_PORT=.*/CADDY_PORT=10410/; s/^MAILER_WEB_PORT=.*/MAILER_WEB_PORT=10425/' "$saved_env" > "$config_env"
printf 'MCR_BIND=0.0.0.0\n' >> "$config_env"
config --mode dev > "$T_DIR/mcr-ports.json"
run jq -e '.services.mcr.environment.CADDY_PORT == "10410" and .services.mcr.environment.MAILER_WEB_PORT == "10425" and .services.mcr.environment.MCR_PROBE_MODE == "docker"' "$T_DIR/mcr-ports.json"
assert_rc 0 'the control room receives the overridden stack ports it lists'
run jq -e '.services.mcr.environment.MCR_BIND == "0.0.0.0" and (.services.mcr.ports | length) == 1 and .services.mcr.ports[0].host_ip == "127.0.0.1" and .services.mcr.ports[0].target == (.services.mcr.ports[0].published | tonumber)' "$T_DIR/mcr-ports.json"
assert_rc 0 'the Docker development MCR listener binds internally while its sole published port stays loopback'
run jq -e '.services.mcr.environment.MCR_PUBLISH_BIND == "127.0.0.1" and .services.mcr.environment.MCR_HOSTS == ""' "$T_DIR/mcr-ports.json"
assert_rc 0 'MCR knows its effective default publication; only local Docker supplies fixed proxy names'
mcr_lan_env="$T_DIR/mcr-lan.env"
sed -E 's/^MCR_PUBLISH_BIND=.*/MCR_PUBLISH_BIND=0.0.0.0/; s/^MCR_HOSTS=.*/MCR_HOSTS=mcr.example.test,mcr/' "$saved_env" > "$mcr_lan_env"
config_env="$mcr_lan_env"
config --mode dev > "$T_DIR/mcr-lan.json"
run jq -e '.services.mcr.ports[0].host_ip == "0.0.0.0" and .services.mcr.environment.MCR_PUBLISH_BIND == "0.0.0.0" and .services.mcr.environment.MCR_HOSTS == "mcr.example.test,mcr" and .services.mcr.environment.MCR_QA_PROXY_BIND == "127.0.0.1" and .services.mcr.environment.MCR_QA_NGINX_BIND == "127.0.0.1"' "$T_DIR/mcr-lan.json"
assert_rc 0 'explicit MCR LAN publication and allowed hosts reach the server without opening the other edges'
for edge in CADDY_BIND NGINX_BIND; do
  edge_env="$T_DIR/$edge.env"
  sed "s/^$edge=.*/$edge=0.0.0.0/" "$saved_env" > "$edge_env"
  config_env="$edge_env"
  config --mode dev > "$T_DIR/$edge.json"
  if [ "$edge" = CADDY_BIND ]; then caddy_bind=0.0.0.0; nginx_bind=127.0.0.1; else caddy_bind=127.0.0.1; nginx_bind=0.0.0.0; fi
  run jq -e --arg caddy "$caddy_bind" --arg nginx "$nginx_bind" '.services.mcr.environment.MCR_QA_LOCAL_DOCKER == "1" and .services.mcr.environment.MCR_QA_PROXY_BIND == $caddy and .services.mcr.environment.MCR_QA_NGINX_BIND == $nginx' "$T_DIR/$edge.json"
  assert_rc 0 "$edge override reaches the corresponding QA process bind and preserves the other loopback bind"
done
config_env="$saved_env"
sed -E 's/^APP_SECRET=.*/APP_SECRET=/' "$saved_env" > "$T_DIR/empty.env"
config_env="$T_DIR/empty.env"
run config --mode prod
assert_rc 1 'empty required secret fails Compose interpolation'
assert_contains "$T_ERR" APP_SECRET 'failure names the missing key'
for resolved in "$T_DIR/prod.json" "$T_DIR/dev.json"; do
  run jq -e 'all(.services | .php, .worker, .["media-worker"]; .environment.APP_CONTENT_MODEL == "v3")' "$resolved"
  assert_rc 0 'every PHP process receives the default content model'
done
config_env="$T_DIR/model-v4.env"
sed 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=v4/' "$saved_env" > "$config_env"
config --mode prod > "$T_DIR/model-v4.json"
run jq -e 'all(.services | .php, .worker, .["media-worker"]; .environment.APP_CONTENT_MODEL == "v4")' "$T_DIR/model-v4.json"
assert_rc 0 'the environment selects v4 for PHP and both workers'
run jq -e 'all(.services | .php, .worker, .["media-worker"]; .environment.APP_MODULES_AVAILABLE == "")' "$T_DIR/model-v4.json"
assert_rc 0 'no module is made available by default'
config_env="$T_DIR/modules-available.env"
sed 's/^APP_MODULES_AVAILABLE=.*/APP_MODULES_AVAILABLE=comments/' "$saved_env" > "$config_env"
config --mode prod > "$T_DIR/modules-available.json"
run jq -e 'all(.services | .php, .worker, .["media-worker"]; .environment.APP_MODULES_AVAILABLE == "comments")' "$T_DIR/modules-available.json"
assert_rc 0 'the host key reaches PHP and both workers, so all three boot the same module manifest (#2067)'
assert_contains "$T_ROOT/docker/php/Dockerfile" 'docker/php/content-model.sh' 'the image carries the shared selection mechanism'
finish
