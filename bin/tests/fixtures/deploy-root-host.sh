# shellcheck shell=bash
# shellcheck disable=SC2034
# Shared set-up of the suites deploy-receive, deploy-root and deploy-remote (#2069, #2095): a temporary host with the installed entry
# point and wrapper, a Git server (a bare repository) and stand-ins for sudo and flock. Sourced after bin/tests/lib.sh. Nothing is
# contacted; the real bin/deploy-receive.sh and bin/deploy-root.sh run, with their real git commands against the bare repository.
# The trust checks refuse a path with a link in it, so the tests work with the real path of their directory.
T_DIR=$(cd "$T_DIR" && pwd -P)
T_OUT="$T_DIR/stdout"
T_ERR="$T_DIR/stderr"
inst="$T_DIR/example-deploy"
etc="$T_DIR/etc"
state="$T_DIR/state"
account=deploy-acme
canary="$T_DIR/canary-executed"
stubstate="$T_DIR/stubstate"
calls="$T_DIR/calls"
server="$T_DIR/server.git"
work="$T_DIR/work"
REPOSITORY_URL=https://git.example.invalid/acme/site.git
mkdir -p "$inst/lib" "$inst/home" "$etc/$account" "$state" "$T_DIR/stubs" "$stubstate" "$T_DIR/services"
STUB_REAL_GIT=$(command -v git)
touch "$calls"

# install_host <directory>: the files as the administrator installs them. The tests are not root, so four constants of their copy name the
# user who runs them and the temporary directories; nothing else differs (checked in deploy-root.test.sh).
install_host() {
  mkdir -p "$1/lib" "$1/home"
  cp "$T_ROOT/bin/deploy-receive.sh" "$T_ROOT/bin/deploy-root.sh" "$T_ROOT/bin/deploy-persona.sh" "$T_ROOT/bin/deploy-admin.sh" "$1/"
  cp "$T_ROOT"/bin/lib/{deploy-alphabets,deploy-target,env-value,fs-probe,deploy-root-config}.sh "$1/lib/"
}
install_host "$inst"
sed -e "s|^SUDO=.*|SUDO=$T_DIR/stubs/sudo|" "$T_ROOT/bin/deploy-receive.sh" > "$inst/deploy-receive.sh"
for name in deploy-root deploy-persona deploy-admin; do
  sed -e "s|^CONFIG_ROOT=.*|CONFIG_ROOT=$etc|" -e "s|^STATE_ROOT=.*|STATE_ROOT=$state|" -e "s|^REQUIRED_UID=.*|REQUIRED_UID=$(id -u)|" -e "s|^STACK_OWNER=.*|STACK_OWNER=$(id -u):$(id -g)|" \
    "$T_ROOT/bin/$name.sh" > "$inst/$name.sh"
done
sed -e "s/^TRUSTED_OWNER_UIDS='0'\$/TRUSTED_OWNER_UIDS='0 $(id -u)'/" "$T_ROOT/bin/lib/deploy-root-config.sh" > "$inst/lib/deploy-root-config.sh"

# Stubs cannot read the environment of the test (both scripts start with a fixed one): their settings are files, their paths baked in.
make_stub() { # $1 name; the script on stdin
  sed -e "s|@@STATE@@|$stubstate|g" -e "s|@@CALLS@@|$calls|g" -e "s|@@REAL_GIT@@|$STUB_REAL_GIT|g" -e "s|@@SERVER@@|$server|g" > "$T_DIR/stubs/$1"
  chmod +x "$T_DIR/stubs/$1"
}
stub_set() { printf '%s' "$2" > "$stubstate/$1"; }
stub_reset() { stub_set account "$account"; stub_set fetch_rc 0; stub_set server_token ''; stub_set containers ''; stub_set workers ''; stub_set docker_rc 0; stub_set archive_rc 0; stub_set flock_busy 0; stub_set deploy_rc 0; stub_set php_down 0; }
# with_stub <name> <value> <command…>: one command with a changed stub setting, then the defaults again.
with_stub() { stub_set "$1" "$2"; shift 2; "$@"; stub_reset; }
stub_reset
# sudo as the rule in sudoers allows it: this one program, no argument, nothing of the caller's environment but its name.
make_stub sudo <<'SH'
#!/bin/bash
printf 'sudo %s\n' "$*" >> @@CALLS@@.sudo
[ $# -eq 3 ] && [ "$1 $2" = '-n --' ] || { echo 'sudo: a password is required' >&2; exit 1; }
exec env -i PATH=/usr/bin:/bin SUDO_USER="$(cat @@STATE@@/account)" bash "$3"
SH
# The address of the Git server leads to the bare repository; everything else is the real git with the arguments of the wrapper.
# With a server_token the repository is private: like git, the stand-in asks the helper of the wrapper, and only this token may read.
make_stub git <<'SH'
#!/bin/bash
arguments=(); offered=''
for argument in "$@"; do
  case "$argument" in
    credential.https://git.example.invalid.helper=!*) offered=$(sh -c "${argument#*helper=!} get" </dev/null | sed -n 's/^password=//p') ;;
    https://git.example.invalid/acme/site.git) argument=@@SERVER@@ ;;
    protocol.https.allow=always) argument=protocol.file.allow=always ;;
  esac
  arguments+=("$argument")
done
case " $* " in
  *' fetch '*|*' ls-remote '*)
    printf '%s\n' "$*" >> @@STATE@@/fetches
    env | sort > @@STATE@@/git-env
    [ "$(cat @@STATE@@/fetch_rc)" = 0 ] || { echo 'fatal: secret-detail-of-the-server' >&2; exit 128; }
    token=$(cat @@STATE@@/server_token)
    [ -z "$token" ] || [ "$token" = "$offered" ] || { echo 'fatal: Authentication failed' >&2; exit 128; } ;;
  *' archive '*) [ "$(cat @@STATE@@/archive_rc)" = 0 ] || exit 128 ;;
esac
exec @@REAL_GIT@@ "${arguments[@]}"
SH
# The containers of the host, one line "<id> <project> <mode>" each. A secret in their environment must never be shown.
make_stub docker <<'SH'
#!/bin/bash
printf 'docker %s\n' "$*" >> @@STATE@@/docker-calls
[ "$(cat @@STATE@@/docker_rc)" = 0 ] || exit 1
case "$1 $2" in
  'ps -aq') cut -d' ' -f1 @@STATE@@/containers ;;
  'inspect --format') awk -v id="$4" '$1 == id { print $2; print "APP_SECRET=secret-of-a-container"; print "DOCKER_MODE=" $3 }' @@STATE@@/containers ;;
  # The volumes of the host, one line "<name> <device> <mount point>" each; a volume without a folder of its own has the device "-".
  'volume ls') cut -d' ' -f1 @@STATE@@/volumes ;;
  'volume inspect') field=2; case "$4" in *Mountpoint*) field=3 ;; esac
    awk -v name="$5" -v field="$field" '$1 == name { print ($field == "-" ? "" : $field); found = 1 } END { exit !found }' @@STATE@@/volumes ;;
  'volume rm') shift 2; for name in "$@"; do grep -v "^$name " @@STATE@@/volumes > @@STATE@@/volumes.next; mv @@STATE@@/volumes.next @@STATE@@/volumes; done ;;
  # The site goes down: the last moment for the former owner of the directory (file at_down).
  'compose -p') : > @@STATE@@/workers; [ ! -s @@STATE@@/at_down ] || bash @@STATE@@/at_down ;;
  'ps -a') cat @@STATE@@/workers ;;
  # A command in the php container of the stack: runs here for real, with a folder of the test as its data volume.
  'exec acme-dev_php') [ "$(cat @@STATE@@/php_down)" = 0 ] || { echo 'container is not running' >&2; exit 1; }
    # php_says: what a program in the container writes into the answer.
    [ ! -s @@STATE@@/php_says ] || { cat @@STATE@@/php_says; exit 0; }
    shift 2; arguments=()
    for argument in "$@"; do arguments+=("${argument//\/var\/www\/html\/backend\/var\/data/@@STATE@@/data}"); done
    exec "${arguments[@]}" ;;
  *) exit 90 ;;
esac
SH
: > "$stubstate/volumes"
# flock on a descriptor (the wrapper) and with a file and a command (the general-shell path of bin/deploy.sh).
make_stub flock <<'SH'
#!/bin/bash
case "$2" in *[!0-9]*) shift 2; exec "$@" ;; esac
echo "$*" >> @@STATE@@/flock-calls
# What another command does with the stack while this one waits for the lock (file at_lock).
[ ! -s @@STATE@@/at_lock ] || bash @@STATE@@/at_lock
# flock_busy: 0 none, 1 every lock, another number only the lock of this descriptor.
busy=$(cat @@STATE@@/flock_busy)
case "$busy" in 0|1) exit "$busy" ;; *) [ "${!#}" != "$busy" ] ;; esac
SH
PATH="$T_DIR/stubs:$PATH"

# ---- the Git server: main and develop, releases of a project whose host script only records its call and switches current ----
work_git() { "$STUB_REAL_GIT" -C "$work" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null "$@"; }
"$STUB_REAL_GIT" init -q --bare "$server"
mkdir -p "$work/bin" "$work/docker"
"$STUB_REAL_GIT" init -q "$work"
work_git checkout -q -b develop
cat > "$work/bin/deploy-host.sh" <<SH
#!/bin/bash
# Deployment freshness guard v1.
# Maintenance through public checks v1.
: origin_check=\${12:-remote}
printf 'host-script %s\n' "\$*" >> "$calls"
echo "\$0" > "$calls.script"
env | sort > "$calls.env"
ls -A "\$1/tmp" > "$calls.tmp"
cat > "$calls.stdin"
if ( : >&9 ) 2>/dev/null; then echo held; else echo free; fi > "$calls.lock"
# "listener" names the process that reads the output: it dies now, and the caller gets the signal of a closed connection.
if [ -s "$stubstate/listener" ]; then kill -9 "\$(cat "$stubstate/listener")"; kill -HUP "\$PPID"; fi
if [ "\$(cat "$stubstate/deploy_rc")" = kill ]; then
  echo migration >&4
  kill -9 "\$\$"
fi
[ "\$(cat "$stubstate/deploy_rc")" = 0 ] || exit "\$(cat "$stubstate/deploy_rc")"
# host_moment: "dies before" or "dies after" the switch takes the script that called it along, like a power failure; "fails after" is a step after the health check.
moment=''; [ ! -s "$stubstate/host_moment" ] || read -r moment < "$stubstate/host_moment"
dies() { . "$T_ROOT/bin/tests/fixtures/process.sh"; kill_callers "\$PPID" 'deploy-(admin|root)'; kill -9 "\$\$"; }
[ "\$moment" != 'dies before' ] || dies
rm -f "\$1/current"
ln -s "\$1/releases/\$2" "\$1/current"
sync -f "\$1"
printf '%s\n' "\$5" > "\$1/releases/\$2/.deploy-version"
[ "\$moment" != 'dies after' ] || dies
[ "\$moment" != 'fails after' ] || exit 1
SH
echo 'services: {}' > "$work/docker/compose.yml"
work_git add -A
# commit_on <branch> <message>: a commit on that branch (created from the current one if new), pushed; prints the id.
commit_on() {
  work_git checkout -q "$1" 2>/dev/null || work_git checkout -q -b "$1"
  printf '%s\n' "$2" >> "$work/history.txt"
  work_git add -A
  work_git commit -q -m "$2"
  work_git push -q "$server" "HEAD:refs/heads/$1"
  work_git rev-parse HEAD
}
merge_to_main() { work_git push -q -f "$server" "$1:refs/heads/main"; } # $1 commit
tag() { work_git tag -f -a -m "$1" "$1" "$2" >/dev/null; work_git push -q -f "$server" "refs/tags/$1"; } # $1 name, $2 commit
untag() { work_git tag -d "$1" >/dev/null; work_git push -q "$server" ":refs/tags/$1"; }
first=$(commit_on develop 'first release')
sha=$(commit_on develop 'second release')
merge_to_main "$sha"

# write_conf <env> [extra line…]: the configuration of the account for one environment and its stack directory with an .env.
write_conf() {
  local env=$1 port; shift
  case "$env" in dev) port=103 ;; stage) port=203 ;; *) port=303 ;; esac
  mkdir -p "$T_DIR/services/acme-$env"
  chmod 755 "$T_DIR/services/acme-$env"
  [ -e "$T_DIR/services/acme-$env/.env" ] || (umask 077; echo 'APP_SECRET=synthetic-host-secret' > "$T_DIR/services/acme-$env/.env")
  {
    printf 'ENV=%s\nSTACK=acme-%s\nBASE=%s\nURL=https://127.0.0.1:%s10\n' "$env" "$env" "$T_DIR/services/acme-$env" "$port"
    printf 'REPOSITORY_URL=%s\nNGINX_PORT=%s00\nCADDY_PORT=%s10\nKEEP=3\nREPOSITORY=acme/site\nPATH=%s:/usr/bin:/bin\n' "$REPOSITORY_URL" "$port" "$port" "$T_DIR/stubs"
    for line in "$@"; do printf '%s\n' "$line"; done
  } > "$etc/$account/$env.conf"
  chmod 644 "$etc/$account/$env.conf"
}
write_conf dev
base="$T_DIR/services/acme-dev"

# call <request>: the request arrives as SSH_ORIGINAL_COMMAND, exactly as sshd sets it, and takes the whole way through both scripts.
call() { : > "$calls"; run env SSH_ORIGINAL_COMMAND="$1" bash "$inst/deploy-receive.sh" </dev/null; }
# root_call <standard input> [argument…]: the wrapper alone, as an account with a stolen key can call it through sudo.
root_call() { local input=$1; shift; : > "$calls"; run env -i PATH=/usr/bin:/bin SUDO_USER="$(cat "$stubstate/account")" bash "$inst/deploy-root.sh" "$@" < <(printf '%s' "$input"); }

installed_files_sum() { # checksum of the seven installed files, as the hello request prints it
  cat "$inst/deploy-receive.sh" "$inst/deploy-root.sh" "$inst/lib/deploy-alphabets.sh" "$inst/lib/deploy-target.sh" "$inst/lib/env-value.sh" "$inst/lib/fs-probe.sh" "$inst/lib/deploy-root-config.sh" \
    | shasum -a 256 | cut -d' ' -f1
}

# admin <what the administrator types> <argument…>: bin/deploy-admin.sh in a terminal of the host.
admin() {
  local typed=$1; shift
  : > "$calls"; : > "$stubstate/docker-calls"
  run bash "$inst/deploy-admin.sh" "$@" < <(printf '%b' "$typed")
}

# older_stack <commit>: the target acmeshop-dev has its place below $T_DIR/srv ($new) and still lies in the home of a user ($old). layout builds it as a
# deployment of the older set-up left it, with a current link that names the former place and two volumes that point into it.
older_stack() {
  old="$T_DIR/home/deploy/services/acmeshop-dev"; new="$T_DIR/srv/acmeshop-dev"; older_commit=$1
  write_conf dev
  sed -e 's/^STACK=.*/STACK=acmeshop-dev/' -e "s#^BASE=.*#BASE=$new#" "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"
}
layout() {
  rm -rf "${T_DIR:?}/home" "${T_DIR:?}/srv"
  mkdir -p "$old/releases" "$old/tmp" "$old/docker-data/media/private/a1" "$old/docker-data/mail/2026" "$T_DIR/srv"
  chmod 777 "$T_DIR/home/deploy"
  printf 'APP_NAME=acmeshop-dev\nAPP_SECRET=synthetic-host-secret\nMEDIA_VOLUME_PATH=./docker-data/media\n' > "$old/.env"; chmod 644 "$old/.env"
  echo picture > "$old/docker-data/media/private/a1/original"; echo mail > "$old/docker-data/mail/2026/a.eml"
  mkdir "$old/releases/$older_commit"; "$STUB_REAL_GIT" -C "$server" archive "$older_commit" | tar -xf - -C "$old/releases/$older_commit"
  ln -s "$old/releases/$older_commit" "$old/current"
  printf 'acmeshop-dev_media %s /m/media\nacmeshop-dev_mail %s /m/mail\nacmeshop-dev_mariadb_data - /m/db\n' "$old/docker-data/media" "$old/docker-data/mail" > "$stubstate/volumes"
  printf 'acmeshop-dev_%s running\n' php worker > "$stubstate/workers"
}
# The second word is only read when nothing of the stack runs, as after an interrupted move.
move() { admin "$1stopped\n" dev acmeshop-dev adopt "${2:-$old}"; } # $1 what is typed, $2 the former directory
