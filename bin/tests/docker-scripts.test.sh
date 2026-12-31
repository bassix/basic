#!/bin/bash
# Start/stop isolation cases of the Docker scripts.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout with spaces"
mkdir -p "$root/bin" "$root/docker-data" "$T_DIR/stubs"
cp "$T_ROOT"/bin/{_base,_project,_docker,docker-list,docker-up,docker-down,docker-ps,env-check,setup,agent-setup}.sh "$root/bin/"
mkdir -p "$root/bin/lib"
cp "$T_ROOT"/bin/lib/{compose-defaults,image-permissions,env-value,resource-gate}.sh "$root/bin/lib/"
cp "$T_ROOT"/docker-compose* "$root/"
# Local and CD persona cases need a development template. The shipped template defaults to production.
sed 's/^DOCKER_MODE=.*/DOCKER_MODE=dev/' "$T_ROOT/.env.dist" > "$root/.env.dist"
mkdir -p "$root/docker/nginx"
cp "$T_ROOT/docker/nginx/entrypoint-http-redirect.sh" "$root/docker/nginx/"
mkdir -p "$root/docker/php"
cp "$T_ROOT/docker/php/content-model.sh" "$root/docker/php/"
mkdir -p "$root/.agents"
cp -R "$T_ROOT/.agents/templates" "$root/.agents/templates"
mkdir -p "$root/.agents/skills"
export DOCKER_LIST_ROOT="$root" DOCKER_CALLS="$T_DIR/docker-calls" DB_CHOICE="$T_DIR/db-choice"
export DOCKER_HISTORY="$T_DIR/docker-history" GIT_STUB_CALLS="$T_DIR/git-calls" MODE_CHOICE="$T_DIR/mode-choice" ADMIN_CHOICE="$T_DIR/admin-choice" ROBOTS_CHOICE="$T_DIR/robots-choice" HSTS_CHOICE="$T_DIR/hsts-choice"
export COMMIT_CHOICE="$T_DIR/commit-choice"
export MODEL_CHOICE="$T_DIR/model-choice"
unset DOCKER_ENV_FILE DB DOCKER_MODE APP_CONTENT_MODEL
cat > "$T_DIR/stubs/git" <<'SH'
#!/bin/bash
# Stub for setup.sh: reports the hooks path from GIT_STUB_HOOKS_PATH and records every call.
printf '%s\n' "$*" >> "$GIT_STUB_CALLS"
if [ "$*" = 'config --get core.hooksPath' ]; then
  [ -z "${GIT_STUB_HOOKS_PATH:-}" ] || printf '%s\n' "$GIT_STUB_HOOKS_PATH"
  [ -n "${GIT_STUB_HOOKS_PATH:-}" ]
fi
if [ "${3:-}" = rev-parse ]; then
  [ -n "${GIT_STUB_COMMIT:-}" ] || exit 1
  printf '%s\n' "$GIT_STUB_COMMIT"
fi
SH
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf '%s\n' "$@" > "$DOCKER_CALLS"
printf '%s\n' "$*" >> "$DOCKER_HISTORY"
printf '%s\n' "${DB:-}" > "$DB_CHOICE"
printf '%s\n' "${DOCKER_MODE:-}" > "$MODE_CHOICE"
printf '%s\n' "${NGINX_ADMIN_MODE:-}" > "$ADMIN_CHOICE"
printf '%s\n' "${ROBOTS_NOINDEX:-}" > "$ROBOTS_CHOICE"
printf '%s\n' "${HSTS_POLICY:-}" > "$HSTS_CHOICE"
printf '%s\n' "${APP_COMMIT:-}" > "$COMMIT_CHOICE"
printf '%s\n' "${APP_CONTENT_MODEL:-}" > "$MODEL_CHOICE"
case "$*" in *' wget '*) [ -z "${API_STUB:-}" ] || { printf '%s\n' "$API_STUB" >&2; exit 1; } ;; esac
exit 0
SH
chmod +x "$T_DIR/stubs/"*
PATH="$T_DIR/stubs:$PATH"
export PATH
run "$root/bin/setup.sh"
assert_rc 0 'setup prepares a new ignored environment before skeletons exist'
assert_contains "$T_OUT" 'SKIP stack setup' 'missing skeletons are explicit'
# A new file is a local environment, an explicit mode and an existing file are respected, --secrets-only stays strict (#1997).
mode_of() { sed -n 's/^DOCKER_MODE=//p' "${1:-$root/.env}"; }
cp "$root/.env.dist" "$T_DIR/dev.dist"; cp "$T_ROOT/.env.dist" "$root/.env.dist"; rm "$root/.env"
run "$root/bin/setup.sh"
assert_eq dev "$(mode_of)" 'a new environment file is for local work'
assert_eq 1 "$(grep -c 'local environment; for a server see docs/go-live.md' "$T_OUT")" 'one line says so'
# A file somebody names may be for a server: it keeps prod unless the mode is named as well.
run env DOCKER_ENV_FILE="$T_DIR/new-server.env" "$root/bin/setup.sh"
assert_rc 0 'setup prepares a named environment file'
assert_eq prod "$(mode_of "$T_DIR/new-server.env")" 'a new file named with DOCKER_ENV_FILE keeps the strict mode'
assert_not_contains "$T_OUT" 'local environment' 'a named file is not called local'
run env DOCKER_ENV_FILE="$T_DIR/new-staging.env" DOCKER_MODE=staging "$root/bin/setup.sh"
assert_eq staging "$(mode_of "$T_DIR/new-staging.env")" 'a named file takes the explicit mode'
# Graphify is a download: only a checkout with a Gitea server and a token starts it (#1997).
printf '#!/bin/bash\nprintf "%%s\\n" "$*" >> "%s"\n' "$T_DIR/graphify-calls" > "$root/bin/graphify.sh"
chmod +x "$root/bin/graphify.sh"
: > "$T_DIR/graphify-calls"
cp "$root/.env" "$T_DIR/no-agents.env"
for pair in 'GITEA_URL= GITEA_TOKEN=' 'GITEA_URL=https://git.example.invalid GITEA_TOKEN=' 'GITEA_URL= GITEA_TOKEN=test-only'; do
  sed -e "s|^GITEA_URL=.*|${pair% *}|" -e "s|^GITEA_TOKEN=.*|${pair#* }|" "$T_DIR/no-agents.env" > "$root/.env"
  run "$root/bin/setup.sh"
  assert_rc 0 "setup runs with $pair"
  assert_contains "$T_OUT" 'Graphify, the code graph for AI agents, is not installed' "one line says that Graphify is left out ($pair)"
done
assert_eq '' "$(cat "$T_DIR/graphify-calls")" 'nobody downloads agent tools without a Gitea server and a token'
for key in GITEA_TOKEN GITEA_TOKEN_CODEX; do
  : > "$T_DIR/graphify-calls"
  sed -e 's|^GITEA_URL=.*|GITEA_URL=https://git.example.invalid|' -e "s|^$key=.*|$key=test-only|" "$T_DIR/no-agents.env" > "$root/.env"
  run "$root/bin/setup.sh"
  assert_eq ensure "$(cat "$T_DIR/graphify-calls")" "setup prepares the code graph once with $key"
  assert_not_contains "$T_OUT" 'is not installed' "no line about a missing Graphify with $key"
done
rm "$root/bin/graphify.sh"; cp "$T_DIR/no-agents.env" "$root/.env"
for mode in prod staging; do
  rm "$root/.env"
  run env DOCKER_MODE="$mode" "$root/bin/setup.sh"
  assert_rc 0 "a fresh setup accepts $mode"
  assert_eq "$mode" "$(mode_of)" "a new file keeps the explicit mode $mode"
  assert_not_contains "$T_OUT" 'local environment' "$mode is not called local"
  run "$root/bin/setup.sh"
  assert_eq "$mode" "$(mode_of)" "an existing file keeps $mode"
  assert_not_contains "$T_OUT" 'local environment' 'an existing file is no new environment'
done
rm "$root/.env"
run "$root/bin/setup.sh" --secrets-only
assert_eq prod "$(mode_of)" '--secrets-only, used for the file of a server, keeps the mode of the template'
rm "$root/.env"; mv "$T_DIR/dev.dist" "$root/.env.dist"
run "$root/bin/setup.sh"
assert_not_contains "$GIT_STUB_CALLS" 'config core.hooksPath .githooks' 'setup no longer sets a hooks path'
assert_not_contains "$GIT_STUB_CALLS" 'unset' 'setup leaves an unset hooks path alone'
for old in .githooks "$root/.githooks"; do
  : >"$GIT_STUB_CALLS"
  GIT_STUB_HOOKS_PATH=$old run "$root/bin/setup.sh"
  assert_contains "$GIT_STUB_CALLS" 'config --unset core.hooksPath' "setup removes a hooks path that points to $old"
done
: >"$GIT_STUB_CALLS"
GIT_STUB_HOOKS_PATH=/somewhere/else run "$root/bin/setup.sh"
assert_not_contains "$GIT_STUB_CALLS" 'unset' 'setup keeps an unrelated hooks path'
run "$root/bin/env-check.sh"
assert_rc 0 'setup preserves key order'
. "$root/bin/_project.sh"
for key in APP_SECRET SETUP_TOKEN SECRETS_KEY; do
  value=$(env_value "$root/.env" "$key")
  [ ${#value} -ge 40 ] && pass "$key was generated" || fail "$key was not generated"
  assert_not_contains "$T_OUT" "$value" 'generated value is never printed'
done
# A new .env starts with MAIL_PERSONAS=1 (#1668): setup fills the local role addresses and three distinct mailbox passwords once.
assert_eq 'MAIL_PERSONAS=1' "$(grep '^MAIL_PERSONAS=' "$root/.env")" 'a new environment has the persona mailboxes on'
for role in admin editorial contact; do
  key=MAIL_PERSONA_$(printf '%s' "$role" | tr '[:lower:]' '[:upper:]')
  assert_eq "qa-$role-local-docker@example.invalid" "$(env_value "$root/.env" "$key")" "$key is the local role address"
  value=$(env_value "$root/.env" "${key}_PASSWORD")
  case "$value" in *[!0-9a-f]*|'') fail "${key}_PASSWORD was not generated" ;; *) [ ${#value} = 32 ] && pass "${key}_PASSWORD was generated" || fail "${key}_PASSWORD has a wrong length" ;; esac
  assert_not_contains "$T_OUT" "$value" 'a mailbox password is never printed'
done
assert_eq 3 "$(sed -n 's/^MAIL_PERSONA_[A-Z]*_PASSWORD=//p' "$root/.env" | sort -u | wc -l | tr -d ' ')" 'the three mailbox passwords differ'
before=$(shasum "$root/.env")
run "$root/bin/setup.sh"
assert_rc 0 'repeated setup succeeds'
assert_eq "$(shasum "$root/.env")" "$before" 'existing values and key order are unchanged'
# A CD host's .env prepared on the operator machine gets that environment's role addresses, so its first deploy needs no
# second provisioning round (docs/cd.md); an unknown environment is refused before anything is written.
run env DOCKER_ENV_FILE="$T_DIR/host.env" PERSONA_ENVIRONMENT=dev "$root/bin/setup.sh" --secrets-only
assert_rc 0 'setup prepares a host environment file'
assert_eq 'qa-contact-dev@example.invalid' "$(env_value "$T_DIR/host.env" MAIL_PERSONA_CONTACT)" 'a dev host gets the dev role addresses'
assert_not_contains "$T_DIR/host.env" 'local-docker@' 'no local address reaches the host file'
run env DOCKER_ENV_FILE="$T_DIR/host.env" PERSONA_ENVIRONMENT=dev "$root/bin/setup.sh" --secrets-only
assert_not_contains "$T_ERR" 'were kept' 'matching addresses need no hint'
run env DOCKER_ENV_FILE="$T_DIR/host.env" PERSONA_ENVIRONMENT=stage "$root/bin/setup.sh" --secrets-only
assert_contains "$T_ERR" 'Persona addresses already set' 'other existing addresses are kept with one hint'
assert_eq 'qa-contact-dev@example.invalid' "$(env_value "$T_DIR/host.env" MAIL_PERSONA_CONTACT)" 'existing addresses are never replaced'
assert_not_contains "$T_ERR" 'qa-contact-dev@' 'the hint names no address'
run env DOCKER_ENV_FILE="$T_DIR/other.env" PERSONA_ENVIRONMENT=prod "$root/bin/setup.sh" --secrets-only
assert_rc 1 'an unknown persona environment is refused'
[ "$(env_value "$T_DIR/other.env" MAIL_PERSONA_ADMIN)" = '' ] && pass 'no persona address is written for a refused environment' || fail 'a refused environment wrote an address'
sed 's/^MAIL_PERSONAS=1$/MAIL_PERSONAS=0/' "$root/.env.dist" > "$T_DIR/off.env"
run env DOCKER_ENV_FILE="$T_DIR/off.env" PERSONA_ENVIRONMENT=prod "$root/bin/setup.sh" --secrets-only
assert_rc 0 'the persona environment is not consulted while MAIL_PERSONAS=0'
# Restore the shipped default for the production wrapper cases.
cp "$T_ROOT/.env.dist" "$root/.env.dist"
cp "$root/.env.dist" "$root/.env"
run "$root/bin/setup.sh" --secrets-only
assert_rc 0 'setup prepares the default production environment'
assert_contains "$T_OUT" 'skipping persona mailboxes' 'default production setup explains the skip'
assert_eq 0 "$(grep -cE '^MAIL_PERSONA_[A-Z_]+=.' "$root/.env")" 'default production setup leaves all persona values empty'
# A key the newer .env.dist gained is named (never a value) and inserted only by --sync: existing lines, comments and
# a trailing multi-line value stay byte-identical, the environment is backed up first with mode 600.
cp "$root/.env" "$root/.env.keep"
# Canaries: a distinctive value in the environment and in the template line that --sync inserts. Neither may reach stdout or stderr.
env_canary=CANARY-ENV-VALUE-5d1c9e
dist_canary=CANARY-DIST-VALUE-b27a40
cp "$root/.env.dist" "$root/.env.dist.keep"
printf '\nSYNC_TEST_ANCHOR=kept\n\n# New template key\nSYNC_TEST_MISSING=%s\n' "$dist_canary" >>"$root/.env.dist"
{ printf '# operator note\nMULTI_NOTE_ONLY_IN_COMMENT\n'; sed -E "s/^APP_SECRET=.*/APP_SECRET=$env_canary/" "$root/.env.keep"; printf '\nSYNC_TEST_ANCHOR=kept\n'; } >"$root/.env.prefix"
{ cat "$root/.env.prefix"; printf 'continuation="line1\nline2"\n'; } >"$root/.env"
{ cat "$root/.env.prefix"; printf '\n# New template key\nSYNC_TEST_MISSING=%s\n' "$dist_canary"; printf 'continuation="line1\nline2"\n'; } >"$root/.env.expected"
cp "$root/.env" "$root/.env.before"
run "$root/bin/env-check.sh"
assert_rc 1 'a missing template key is refused'
assert_contains "$T_ERR" SYNC_TEST_MISSING 'the missing key is named'
run "$root/bin/env-check.sh" --sync
assert_rc 0 'sync inserts the missing key'
cmp -s "$root/.env.expected" "$root/.env" && pass 'template block is inserted before trailing text and existing bytes are preserved' || fail 'sync changed existing content or inserted the block in the wrong place'
assert_contains "$root/.env" "$dist_canary" 'the inserted key carries its template value (the canary is really in play)'
# T_OUT and T_ERR are file paths: the first form of this check concatenated the paths and could never fail.
for canary in "$env_canary" "$dist_canary"; do
  assert_not_contains "$T_OUT" "$canary" 'no value reaches stdout'
  assert_not_contains "$T_ERR" "$canary" 'no value reaches stderr'
done
mv "$root/.env.dist.keep" "$root/.env.dist"
backup=$(ls "$root"/.env.bak-* | head -n 1)
cmp -s "$backup" "$root/.env.before" && pass 'the backup equals the original' || fail 'the backup differs'
assert_eq "$(stat -c %a "$backup" 2>/dev/null || stat -f %Lp "$backup")" 600 'the backup is mode 600'
cp "$root/.env.keep" "$root/.env"
rm -f "$root"/.env.bak-* "$root/.env.keep" "$root/.env.before" "$root/.env.prefix" "$root/.env.expected"
rm -rf "$root/docker-data/media" "$root/docker-data/mail"
run "$root/bin/docker-ps.sh" --db sqlite
assert_rc 0 'wrapper accepts paths with spaces'
[ -d "$root/docker-data/media" ] && [ -d "$root/docker-data/mail" ] && pass 'every Compose wrapper creates the media and mail bind directories first (#952)' || fail 'bind directories media and mail are created by the wrapper'
assert_contains "$DOCKER_CALLS" "$root/docker-compose.php.yml" 'Compose receives a complete path argument'
assert_eq "$(cat "$DB_CHOICE")" sqlite 'engine choice is exported to Compose'
assert_eq "$(cat "$MODE_CHOICE")" prod 'configured default mode is exported to Compose'
run "$root/bin/docker-ps.sh" --mode staging
assert_rc 0 'explicit staging mode resolves'
assert_eq "$(cat "$MODE_CHOICE")" staging 'CLI mode overrides the template production mode in Compose'
run "$root/bin/docker-down.sh" --mode dev
assert_rc 0 'down succeeds'
assert_not_contains "$DOCKER_CALLS" --volumes 'ordinary down preserves volumes'
run "$root/bin/docker-down.sh" --mode dev --volumes
assert_rc 0 'volume deletion requires its explicit flag and checkout guard'
assert_contains "$DOCKER_CALLS" --volumes 'explicit flag reaches Compose'
rm -f "$DOCKER_CALLS"
run "$root/bin/docker-up.sh"
assert_rc 1 'application start fails clearly while skeletons are missing'
[ ! -f "$DOCKER_CALLS" ] && pass 'missing skeleton does not invoke Docker' || fail 'unexpected Docker invocation'
mkdir -p "$root/backend" "$root/frontend"
printf '{}\n' > "$root/backend/composer.json"
printf '{}\n' > "$root/frontend/package.json"
: >"$DOCKER_HISTORY"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run "$root/bin/docker-up.sh" --mode dev
assert_rc 1 'overload refuses Compose build and dependency installation'
assert_not_contains "$DOCKER_HISTORY" ' build' 'failed admission never builds application images'
assert_not_contains "$DOCKER_HISTORY" ' install ' 'failed admission never installs dependencies'
GIT_STUB_COMMIT=012345abcdef APP_COMMIT=stale run "$root/bin/docker-up.sh" --mode dev
assert_rc 0 'development resolves the mounted checkout commit on the host'
assert_contains "$DOCKER_CALLS" docker-compose.mailer.personas.yml 'make dev selects personas with the shipped defaults'
assert_eq 6 "$(grep -cE '^MAIL_PERSONA_[A-Z_]+=.' "$root/.env")" 'make dev fills all six values after production setup'
assert_eq prod "$(env_value "$root/.env" DOCKER_MODE)" 'make dev leaves the configured default alone'
assert_eq 012345abcdef "$(cat "$COMMIT_CHOICE")" 'local HEAD replaces a stale inherited development commit'
assert_contains "$GIT_STUB_CALLS" "-C $root rev-parse --short=12 HEAD" 'Git resolves the selected checkout even when its path has spaces'
APP_COMMIT=stale run "$root/bin/docker-up.sh" --mode dev
assert_rc 0 'development still starts when Git metadata is unavailable'
assert_eq dev "$(cat "$COMMIT_CHOICE")" 'missing Git metadata falls back to dev'
for mode in prod staging; do
  : > "$DOCKER_HISTORY"
  GIT_STUB_COMMIT=012345abcdef APP_COMMIT=deployed run "$root/bin/docker-up.sh" --mode "$mode"
  assert_rc 0 "$mode still starts with its deployment commit"
  assert_eq deployed "$(cat "$COMMIT_CHOICE")" "$mode keeps the deployment commit instead of the local HEAD"
  assert_not_contains "$DOCKER_HISTORY" '/api/health' "$mode warms its cache in the image and sends no first request"
done
: > "$DOCKER_HISTORY"
run "$root/bin/docker-up.sh" --mode dev
assert_rc 0 'development installs dependencies before starting the stack'
# The website gives the API four seconds; the first request of a development stack takes longer (#1997).
assert_eq 'up exec' "$(grep -oE ' up -d | exec -T nginx wget .*/api/health$' "$DOCKER_HISTORY" | awk '{print $1}' | tr '\n' ' ' | sed 's/ $//')" 'the API gets its first request after the start and before a person opens a page'
API_STUB='  HTTP/1.1 503 Service Unavailable' run "$root/bin/docker-up.sh" --mode dev
assert_rc 0 'an API that answers before the migrations is ready'
: > "$DOCKER_HISTORY"
API_STUB='wget: download timed out' run "$root/bin/docker-up.sh" --mode dev
assert_rc 1 'an API without an answer stops the start'
assert_eq 3 "$(grep -c ' wget ' "$DOCKER_HISTORY")" 'a slow computer gets three tries'
assert_contains "$T_ERR" 'See the reason with: make logs ARGS="php nginx"' 'the message names the command to look'
assert_not_contains "$T_OUT" 'https://localhost:10210/' 'no address is printed as if all were well'
run "$root/bin/docker-up.sh" --mode dev
assert_contains "$DOCKER_HISTORY" 'run --rm --no-deps -T node yarn install --immutable' 'development uses the Yarn lockfile'
assert_contains "$DOCKER_HISTORY" 'up -d --no-build --wait' 'development waits for healthy services'
assert_contains "$T_OUT" 'https://localhost:10210/' 'up prints the selected TLS endpoint'
assert_contains "$T_OUT" 'http://localhost:10242/en' 'public watcher has its documented host port'
assert_contains "$T_OUT" 'https://localhost:10210/api/health' 'API health endpoint is listed'
assert_contains "$T_OUT" 'Admin app does not exist yet' 'absent admin is explicit'
assert_not_contains "$T_OUT" 'http://localhost:10243/' 'absent admin has no misleading endpoint'
for port in 10225 10226 10227 10260 10261; do
  assert_contains "$T_OUT" ":$port" "development lists service port $port"
done
run "$root/bin/docker-up.sh" --mode dev
assert_rc 0 'the worker is part of the development stack'
assert_contains "$DOCKER_CALLS" docker-compose.worker.yml 'the worker files reach Compose without a flag'
assert_contains "$DOCKER_CALLS" docker-compose.worker.dev.yml 'the worker overlay reaches Compose'
# Empty NGINX_ADMIN_MODE derives from the mode; an explicit value wins and static in dev without a build warns (#1193).
grep -q '^NGINX_ADMIN_MODE=$' "$root/.env" && pass 'the template leaves NGINX_ADMIN_MODE empty' || fail 'NGINX_ADMIN_MODE not empty in .env'
run "$root/bin/docker-up.sh" --mode dev
assert_eq dev "$(cat "$ADMIN_CHOICE")" 'empty admin mode is dev in dev mode'
assert_not_contains "$T_ERR" 'NGINX_ADMIN_MODE=static' 'no warning for the derived dev mode'
run "$root/bin/docker-up.sh" --mode prod
assert_eq static "$(cat "$ADMIN_CHOICE")" 'empty admin mode is static outside dev mode'
sed -i.bak 's/^NGINX_ADMIN_MODE=.*/NGINX_ADMIN_MODE=static/' "$root/.env"
run "$root/bin/docker-up.sh" --mode dev
assert_eq static "$(cat "$ADMIN_CHOICE")" 'an explicit value in .env wins'
assert_contains "$T_ERR" 'NGINX_ADMIN_MODE=static in dev mode' 'static in dev mode without a build warns'
mkdir -p "$root/frontend/dist/admin/browser"; : > "$root/frontend/dist/admin/browser/index.html"
run "$root/bin/docker-up.sh" --mode dev
assert_not_contains "$T_ERR" 'NGINX_ADMIN_MODE=static in dev mode' 'no warning when the admin build exists'
rm -rf "$root/frontend/dist"
sed -i.bak 's/^NGINX_ADMIN_MODE=.*/NGINX_ADMIN_MODE=/' "$root/.env"
# Empty ROBOTS_NOINDEX derives noindex for dev and staging and never for production; an explicit value wins (#1201).
grep -q '^ROBOTS_NOINDEX=$' "$root/.env" && pass 'the template leaves ROBOTS_NOINDEX empty' || fail 'ROBOTS_NOINDEX not empty in .env'
for pair in dev:1 staging:1 prod:0 minimal:0; do
  run "$root/bin/docker-up.sh" --mode "${pair%%:*}"
  assert_eq "${pair##*:}" "$(cat "$ROBOTS_CHOICE")" "ROBOTS_NOINDEX derives ${pair##*:} for ${pair%%:*}"
done
sed -i.bak 's/^ROBOTS_NOINDEX=.*/ROBOTS_NOINDEX=1/' "$root/.env"
run "$root/bin/docker-up.sh" --mode prod
assert_eq 1 "$(cat "$ROBOTS_CHOICE")" 'an explicit ROBOTS_NOINDEX=1 wins in production'
sed -i.bak 's/^ROBOTS_NOINDEX=.*/ROBOTS_NOINDEX=0/' "$root/.env"
run "$root/bin/docker-up.sh" --mode staging
assert_eq 0 "$(cat "$ROBOTS_CHOICE")" 'an explicit ROBOTS_NOINDEX=0 wins in staging'
sed -i.bak 's/^ROBOTS_NOINDEX=.*/ROBOTS_NOINDEX=/' "$root/.env"
# Empty HSTS_POLICY: transport security with subdomains in production only (R-94-02, #2142); an explicit value wins, a typo starts nothing.
grep -q '^HSTS_POLICY=$' "$root/.env" && pass 'the template leaves HSTS_POLICY empty' || fail 'HSTS_POLICY not empty in .env'
run "$root/bin/docker-up.sh" --mode prod
assert_eq off "$(cat "$HSTS_CHOICE")" 'production mode on localhost binds no other port of the machine'
for pair in prod:subdomains staging:off dev:off minimal:off; do
  APP_PUBLIC_BASE_URL=https://www.example.test run "$root/bin/docker-up.sh" --mode "${pair%%:*}"
  assert_eq "${pair##*:}" "$(cat "$HSTS_CHOICE")" "HSTS_POLICY derives ${pair##*:} for ${pair%%:*}"
  case "$pair" in
    prod:*) assert_eq 'Transport security: browsers will use HTTPS only for www.example.test and every subdomain of it, for one year (HSTS_POLICY=subdomains). To change it, set HSTS_POLICY=host or off before the first visitor' \
      "$(grep '^Transport security' "$T_OUT")" 'production says once what browsers will keep, and how to change it' ;;
    *) assert_not_contains "$T_OUT" 'Transport security' "${pair%%:*} has nothing to say about it" ;;
  esac
done
for value in host off clear; do
  sed -i.bak "s/^HSTS_POLICY=.*/HSTS_POLICY=$value/" "$root/.env"
  run "$root/bin/docker-up.sh" --mode prod
  assert_eq "$value" "$(cat "$HSTS_CHOICE")" "an explicit HSTS_POLICY=$value wins in production"
done
sed -i.bak 's/^HSTS_POLICY=.*/HSTS_POLICY=subdomain/' "$root/.env"
echo untouched > "$HSTS_CHOICE"
run "$root/bin/docker-up.sh" --mode prod
assert_rc 2 'an unknown HSTS_POLICY is refused'
assert_contains "$T_ERR" 'HSTS_POLICY must be off, host, subdomains or clear' 'the refusal names the key and its values'
assert_eq untouched "$(cat "$HSTS_CHOICE")" 'nothing starts with an unknown HSTS_POLICY'
sed -i.bak 's/^HSTS_POLICY=.*/HSTS_POLICY=/' "$root/.env"
run "$root/bin/docker-up.sh" --mode dev --with-worker
assert_rc 2 'the former --with-worker flag is unknown'
printf '{}\n' > "$root/backend/composer.json"
run "$root/bin/docker-up.sh" --without caddy
assert_rc 0 'wrappers accept Caddy deselection'
assert_not_contains "$DOCKER_CALLS" docker-compose.caddy.yml 'deselection reaches Compose'
assert_not_contains "$T_OUT" 'https://localhost:10210/' 'deselected TLS endpoint is omitted'
# make setup in a build-out still named basic renames the Compose project and names the orphaned one (#1049).
b="$T_DIR/buildout"
mkdir -p "$b/docker/nginx"
cp "$T_ROOT/docker/nginx/entrypoint-http-redirect.sh" "$b/docker/nginx/"
mkdir -p "$b/bin/lib" "$b/docker-data" "$b/.agents/skills"
cp "$T_ROOT"/bin/{_base,_project,env-check,setup,agent-setup,project-env}.sh "$b/bin/"
cp "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/env-value.sh" "$T_ROOT/bin/lib/resource-gate.sh" "$b/bin/lib/"
cp -R "$T_ROOT/.agents/templates" "$b/.agents/templates"
cp "$T_ROOT/.env.dist" "$b/.env.dist"; echo '{}' > "$b/.starter.lock"
run env -u DOCKER_LIST_ROOT PROJECT_NAME=acme-shop "$b/bin/setup.sh"
assert_rc 0 'setup in a build-out derives the project environment'
assert_contains "$T_ERR" "project 'basic'" 'the hint names the orphaned Compose project'
assert_not_contains "$T_ERR" ' down' 'the hint prints no removal command'
run env -u DOCKER_LIST_ROOT PROJECT_NAME=acme-shop "$b/bin/setup.sh"
assert_not_contains "$T_ERR" 'orphan' 'a repeated setup prints no hint'
# Setup's ordered steps are stubs: this verifies default seeding without starting Docker. The free memory of the computer that runs the
# test decides nothing here.
export RESOURCE_GATE_DISABLED=1
mkdir -p "$b/backend" "$b/frontend"
printf '{}\n' > "$b/backend/composer.json"
printf '{}\n' > "$b/frontend/package.json"
export SETUP_STEPS="$T_DIR/setup-steps"
for step in docker-up db-migrate seed; do
  cat > "$b/bin/$step.sh" <<'SH'
#!/bin/bash
step=${0##*/}
printf '%s\n' "$step" >> "$SETUP_STEPS"
[ "${SETUP_FAIL_STEP:-}" != "$step" ]
SH
  chmod +x "$b/bin/$step.sh"
done
run env -u DOCKER_LIST_ROOT PROJECT_NAME=acme-shop "$b/bin/setup.sh"
assert_rc 0 'setup seeds starter defaults after successful migrations'
assert_eq "$(printf 'docker-up.sh\ndb-migrate.sh\nseed.sh')" "$(cat "$SETUP_STEPS")" 'setup orders stack, migrations and starter seed'
assert_eq 'make exec ARGS="php php bin/console app:admin:create you@example.com"' "$(tail -n 1 "$T_OUT" | sed 's/^ *//')" 'the last line of setup is the next step'
assert_contains "$T_OUT" "Website      $(ENV_FILE="$b/.env" env_get APP_PUBLIC_BASE_URL)/" 'setup ends with the address of the website'
: > "$SETUP_STEPS"
run env -u DOCKER_LIST_ROOT PROJECT_NAME=acme-shop SETUP_FAIL_STEP=db-migrate.sh "$b/bin/setup.sh"
assert_rc 1 'setup stops when migrations fail'
assert_not_contains "$SETUP_STEPS" seed.sh 'failed migrations never run the starter seed'
assert_contains "$T_ERR" 'step 2 of 3' 'migration failure names its step'
assert_not_contains "$T_OUT" 'Setup is complete' 'a stopped setup does not call itself complete'
# A computer that is short of disk space hears it before anything is written or started (#1997).
: > "$SETUP_STEPS"
mv "$b/.env" "$b/.env.kept"
run env -u DOCKER_LIST_ROOT -u RESOURCE_GATE_DISABLED RESOURCE_GATE_IN_CI=1 RESOURCE_GATE_MIN_DISK_GB=99999999 PROJECT_NAME=acme-shop "$b/bin/setup.sh"
assert_rc 1 'setup stops at once without enough disk space'
assert_contains "$T_ERR" 'of disk space are free, 99999999 GB are expected' 'the shortage is named'
assert_contains "$T_ERR" 'RESOURCE_GATE_DISABLED=1 make setup' 'the way on is named'
assert_eq '' "$(cat "$SETUP_STEPS")" 'nothing was started'
[ ! -e "$b/.env" ] && pass 'no environment file was written' || fail 'no environment file was written'
run env -u DOCKER_LIST_ROOT RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_MIN_DISK_GB=99999999 PROJECT_NAME=acme-shop "$b/bin/setup.sh"
assert_rc 0 'the named command goes on'
rm -f "$b/.env"; mv "$b/.env.kept" "$b/.env"
unset RESOURCE_GATE_DISABLED
# Model validation happens before any Docker invocation, even when setup would also reject keys.
sed -i.bak 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=v5/' "$root/.env"
: > "$DOCKER_HISTORY"
run "$root/bin/docker-up.sh" --mode prod
assert_rc 1 'make up refuses an unknown content model before Docker'
assert_contains "$T_ERR" 'APP_CONTENT_MODEL must be v3 or v4' 'make up prints the shared validation message'
assert_eq "$(cat "$DOCKER_HISTORY")" '' 'an invalid model starts no container'
run env APP_CONTENT_MODEL=v4 "$root/bin/docker-up.sh" --mode prod
assert_rc 0 'an exported model overrides an invalid file value'
assert_eq v4 "$(cat "$MODEL_CHOICE")" 'Compose receives the exported content model'
sed -i.bak 's/^APP_CONTENT_MODEL=.*/APP_CONTENT_MODEL=v4/' "$root/.env"
run env APP_CONTENT_MODEL=v3 "$root/bin/docker-up.sh" --mode prod
assert_rc 0 'an exported v3 overrides a file selecting v4'
assert_eq v3 "$(cat "$MODEL_CHOICE")" 'Compose receives the exported v3'
run "$root/bin/docker-up.sh" --mode prod
assert_rc 0 'an unset model reads the environment file'
assert_eq v4 "$(cat "$MODEL_CHOICE")" 'Compose receives the file model when none is exported'
for model in '' invalid; do
  : > "$DOCKER_HISTORY"
  run env APP_CONTENT_MODEL="$model" "$root/bin/docker-up.sh" --mode prod
  assert_rc 1 'an empty or invalid export is refused rather than replaced by the file'
  assert_contains "$T_ERR" 'APP_CONTENT_MODEL must be v3 or v4' 'exports use the shared model validation'
  assert_eq "$(cat "$DOCKER_HISTORY")" '' 'a refused export starts no container'
done
# The environment alignment rule remains stricter than the model default.
sed '/^APP_CONTENT_MODEL=/d' "$root/.env" > "$root/no-model.env"
run "$root/bin/docker-up.sh" --mode prod --env-file "$root/no-model.env"
assert_rc 1 'setup still refuses a missing template key'
assert_contains "$T_ERR" 'Run bin/env-check.sh --sync' 'the existing key alignment rule explains the required sync'
finish
