#!/bin/bash
# A bind-backed volume created with a stale device (relative or foreign path) is repaired before Compose recreates php (#985).
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout"
mkdir -p "$root/bin" "$root/docker-data" "$T_DIR/stubs" "$root/.agents/skills"
cp "$T_ROOT"/bin/{_base,_project,_docker,docker-list,env-check}.sh "$root/bin/"
mkdir -p "$root/bin/lib" && cp "$T_ROOT/bin/lib/compose-defaults.sh" "$T_ROOT/bin/lib/env-value.sh" "$root/bin/lib/"
cp "$T_ROOT"/docker-compose* "$root/"
cp "$T_ROOT/.env.dist" "$root/.env.dist"
cp "$T_ROOT/.env.dist" "$root/.env"
export DOCKER_LIST_ROOT="$root" DOCKER_CALLS="$T_DIR/docker-calls" DEVICE_MAIL="$T_DIR/device-mail" VOLUME_IN_USE="$T_DIR/in-use"
unset DOCKER_ENV_FILE DB DOCKER_MODE MEDIA_VOLUME_PATH MAIL_VOLUME_PATH
# docker stub: `volume inspect basic_mail` answers the device from DEVICE_MAIL (absent file = no such volume); `volume rm` is
# recorded and refused while VOLUME_IN_USE exists.
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
printf '%s\n' "$*" >> "$DOCKER_CALLS"
case "$*" in
  'volume inspect basic_mail --format '*) [ -f "$DEVICE_MAIL" ] && cat "$DEVICE_MAIL" || exit 1 ;;
  'volume inspect '*) exit 1 ;;
  'volume rm basic_mail') [ ! -e "$VOLUME_IN_USE" ] && rm -f "$DEVICE_MAIL" ;;
esac
SH
chmod +x "$T_DIR/stubs/docker"
PATH="$T_DIR/stubs:$PATH"
export PATH
check() { (. "$root/bin/_docker.sh" --mode dev --db sqlite && docker_bind_volumes); }
: > "$DOCKER_CALLS"
run check
assert_rc 0 'no volume yet: nothing to repair'
assert_not_contains "$DOCKER_CALLS" 'volume rm' 'a missing volume is not removed'
(. "$root/bin/_docker.sh" --mode dev --db sqlite && printf '%s' "$MAIL_VOLUME_PATH") > "$DEVICE_MAIL"
: > "$DOCKER_CALLS"
run check
assert_rc 0 'a volume with the current path is fine'
assert_not_contains "$DOCKER_CALLS" 'volume rm' 'a correct volume is kept'
check_repair() { (. "$root/bin/_docker.sh" --mode dev --db sqlite --repair-volumes && REPAIR_VOLUMES=1 docker_bind_volumes); }
printf '%s' './docker-data/mail' > "$DEVICE_MAIL"
: > "$DOCKER_CALLS"
run check
assert_rc 1 'a stale volume is reported and the command fails by default'
assert_not_contains "$DOCKER_CALLS" 'volume rm' 'nothing is removed without the flag'
assert_contains "$T_ERR" './docker-data/mail' 'the stale device is printed'
assert_contains "$T_ERR" 'docker volume rm basic_mail' 'with the exact fix command'
run check_repair
assert_rc 0 'with --repair-volumes a stale volume with a missing old device is removed'
assert_contains "$DOCKER_CALLS" 'volume rm basic_mail' 'the definition is removed'
[ -d "$root/docker-data/mail" ] && pass 'the host directory stays' || fail 'the host directory was removed'
# the old device holds files the expected path does not have: refused even with the flag
mkdir -p "$T_DIR/old-mail" && : > "$T_DIR/old-mail/file.eml"
printf '%s' "$T_DIR/old-mail" > "$DEVICE_MAIL"
: > "$DOCKER_CALLS"
run check_repair
assert_rc 1 'an old device with different content is never rebound'
assert_not_contains "$DOCKER_CALLS" 'volume rm' 'and nothing is removed'
assert_contains "$T_ERR" 'move them by hand' 'the message says why'
# identical content is fine
(. "$root/bin/_docker.sh" --mode dev --db sqlite && : > "$MAIL_VOLUME_PATH/file.eml")
run check_repair
assert_rc 0 'an old device with the same content may be rebound'
# a volume used by a container stays
printf '%s' '/elsewhere/mail' > "$DEVICE_MAIL"
: > "$VOLUME_IN_USE"
: > "$DOCKER_CALLS"
run check_repair
assert_rc 1 'a stale volume still used by a container is not removed even with the flag'
assert_contains "$T_ERR" 'still used by a container' 'and the message says so'
finish
