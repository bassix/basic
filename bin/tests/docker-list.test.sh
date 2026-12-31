#!/bin/bash
# Mode, precedence and non-evaluation cases of bin/docker-list.sh.
set -u
. "$(dirname "$0")/lib.sh"
LIST="$T_ROOT/bin/docker-list.sh"
root="$T_DIR/project with spaces"
mkdir -p "$root"
for file in "$T_ROOT"/docker-compose*; do touch "$root/$(basename "$file")"; done
export DOCKER_LIST_ROOT="$root"
unset DOCKER_ENV_FILE DB DOCKER_MODE
run "$LIST" --services
assert_rc 0 'default selection succeeds without an environment'
assert_eq "$(cat "$T_OUT" | tr '\n' ' ')" 'php worker media-worker nginx node caddy mariadb ' 'production includes the mail and media workers'
for db in mariadb postgres sqlite; do
  run "$LIST" --mode prod --db "$db" --services
  assert_rc 0 "production supports $db"
  assert_contains "$T_OUT" worker "production $db runs the worker without a flag (step 31)"
  if [ "$db" = sqlite ]; then
    assert_eq "$(cat "$T_OUT" | tr '\n' ' ')" 'php worker media-worker nginx node caddy ' 'SQLite has no service'
  else
    assert_contains "$T_OUT" "$db" 'selected engine is present'
  fi
done
run "$LIST" --mode dev --with-tools --services
assert_rc 0 'development resolves with tools'
for service in php nginx node caddy mariadb postgres mailer worker media-worker adminer phpmyadmin; do
  assert_contains "$T_OUT" "$service" "development resolves $service"
done
assert_eq "$(sort "$T_OUT" | uniq -d)" '' 'services are deduplicated'
run "$LIST" --mode dev --files
assert_contains "$T_OUT" docker-compose.worker.dev.yml 'development adds the worker overlay'
assert_contains "$T_OUT" docker-compose.media-worker.dev.yml 'development adds the isolated media worker overlay'
assert_contains "$T_OUT" docker-compose.mcr.dev.yml 'development adds the control-room overlay'
run "$LIST" --mode minimal --services
assert_eq "$(cat "$T_OUT" | tr '\n' ' ')" 'mariadb postgres mailer ' 'minimal contains only engines and smtp4dev'
run "$LIST" --mode staging --db postgres --services
assert_eq "$(cat "$T_OUT" | tr '\n' ' ')" 'php worker media-worker nginx node caddy postgres mailer ' 'staging includes both workers and smtp4dev'
run "$LIST" --mode supervisor --files
assert_eq "$(cat "$T_OUT" | tr '\n' ' ')" 'docker-compose.yaml docker-compose.supervisor.yml ' 'supervisor mode selects the base file and its own file only'
run "$LIST" --mode supervisor --compose-args
assert_contains "$T_OUT" '-p basic-supervisor' 'the supervisor is a Compose project of its own'
run "$LIST" --mode prod --files
assert_not_contains "$T_OUT" supervisor 'the supervisor is in no other mode'
run "$LIST" --mode e2e
assert_rc 1 'missing e2e overlay fails explicitly'
assert_contains "$T_ERR" docker-compose.e2e.yaml 'missing overlay is identified'
touch "$root/docker-compose.e2e.yaml"
run "$LIST" --mode e2e --files
assert_rc 0 'e2e selection succeeds once its overlay exists'
assert_not_contains "$T_OUT" adminer 'e2e omits tools'
for mode in prod staging dev e2e; do
  run "$LIST" --mode "$mode" --files
  assert_contains "$T_OUT" docker-compose.caddy.yml "$mode includes Caddy"
  run "$LIST" --mode "$mode" --without caddy --files
  assert_rc 0 "$mode can deselect Caddy files"
  assert_not_contains "$T_OUT" caddy "$mode excludes Caddy files"
  run "$LIST" --mode "$mode" --without caddy --services
  assert_not_contains "$T_OUT" caddy "$mode excludes Caddy service"
done
cat > "$root/.env" <<'ENV'
export DOCKER_MODE="minimal"
DOCKER_MODE='prod'
DB=postgres
APP_NAME=basic-test
ENV
printf 'UNUSED=$(touch "%s")\n' "$T_DIR/evaluated" >> "$root/.env"
run "$LIST" --services
assert_rc 0 'quoted environment and last assignment are read'
assert_contains "$T_OUT" postgres 'engine comes from the environment file'
[ ! -e "$T_DIR/evaluated" ] && pass 'environment content is never evaluated' || fail 'environment was evaluated'
run "$LIST" --mode prod --db mariadb --services
assert_contains "$T_OUT" mariadb 'explicit selection overrides the environment file'
for args in '--db invalid' '--mode invalid' '--unknown' '--with-worker' '--without' '--without nginx' '--env-file /nonexistent'; do
  # These fixed test options intentionally split into arguments.
  run "$LIST" $args
  assert_rc 2 "invalid options fail: $args"
done
# Persona mailboxes (#1668): only the explicit switch MAIL_PERSONAS=1 adds the overlay, and only where a sink and the
# application run together (dev, staging, e2e); a missing or other value keeps the anonymous sink files.
for value in '' 0 yes 1; do
  printf 'APP_NAME=basic-test\nMAIL_PERSONAS=%s\n' "$value" > "$root/.env"
  for mode in prod staging dev minimal e2e; do
    run "$LIST" --mode "$mode" --files
    if [ "$value" = 1 ] && [ "$mode" != prod ] && [ "$mode" != minimal ]; then
      assert_contains "$T_OUT" docker-compose.mailer.personas.yml "MAIL_PERSONAS=$value selects the persona overlay in $mode"
    else
      assert_not_contains "$T_OUT" docker-compose.mailer.personas.yml "MAIL_PERSONAS='$value' keeps $mode without the persona overlay"
    fi
  done
done
printf 'APP_NAME=basic-test\nMAIL_PERSONAS=1\n' > "$root/.env"
run "$LIST" --mode dev --services
assert_not_contains "$T_OUT" personas 'the persona overlay is no service of its own'
printf 'APP_NAME=bad;command\n' > "$root/.env"
run "$LIST" --services
assert_rc 2 'invalid project name is rejected'
rm "$root/.env" "$root/docker-compose.php.yml"
run "$LIST"
assert_rc 1 'missing selected Compose file fails'
finish
