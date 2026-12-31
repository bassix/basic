#!/bin/bash
# What a visitor meets while bin/deploy-host.sh switches a release (#2095). Caddy shows the page while everything behind it is replaced, so Caddy itself
# is replaced only when its image, a setting or its configuration has changed, and then last. The stand-in for Compose replaces a container under
# the same conditions as the real one and writes "refused" when nobody answers (fixtures/deploy-stack.sh).
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-stack.sh"
: "${DEPLOY_CALLS:?}" "${base:?}"
mkdir -p "$base/tmp" "$base/releases"
release() { # $1 further line of the Caddyfile, or nothing; commits, unpacks on the host and prints the commit
  local id
  [ -z "$1" ] || printf '# %s\n' "$1" >> "$repo/docker/caddy/Caddyfile"
  git -C "$repo" add -A bin docker docker-compose* backend
  git -C "$repo" -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null commit -q --allow-empty -m "release $1"
  id=$(git -C "$repo" rev-parse HEAD)
  mkdir -p "$base/releases/$id"; git -C "$repo" archive "$id" | tar -xf - -C "$base/releases/$id"
  printf '%s\n' "$id"
}
host() { # $1 commit, $2 verified or back
  export STUB_NEW_TAG="sha-${1:0:12}"
  : > "$DEPLOY_CALLS"; : > "$DEPLOY_CALLS.visitors"
  run bash "$base/releases/$1/bin/deploy-host.sh" "$base" "$1" https://deploy.invalid:10210 3 develop dev "$DEPLOY_REPOSITORY_URL" basic-dev 10200 10210 bassix/basic "${2:-verified}"
}
starts() { grep -c . "$DEPLOY_CALLS.caddy-starts"; }
refused() { grep -c 'refused\|hangs' "$DEPLOY_CALLS.visitors"; } # visitors without an answer: nobody is there, or nginx waits for programs that are gone
runs_with() { [ "$(tail -n 1 "$DEPLOY_CALLS.caddy-starts" | cut -d' ' -f2-)" = "$(cksum < "$base/releases/$1/docker/caddy/Caddyfile")" ]; } # $1 release
ups() { sed -n 's/.* up -d --no-build //p' "$DEPLOY_CALLS" | grep -v -- '--no-recreate' | sed -e 's/--wait-timeout [0-9]* *//' -e 's/ $//'; } # the calls that switch
behind='--wait mariadb php worker media-worker node nginx mailer' last='--no-deps --wait caddy'

# ---- a refusal comes before the first change ----
first=$(release ''); ln -s /etc "$base/current"; host "$first"
assert_rc 1 'a link to something else than a release is refused'
[ ! -e "$base/caddy" ] && [ ! -e "$base/docker-data" ] && pass 'and nothing was made in the stack directory' || fail 'something was made before the refusal' "$(ls -A "$base")"
rm "$base/current"

# ---- the first deployment ----
host "$first"
assert_rc 0 'the first deployment succeeds'
assert_eq "$behind"$'\n'"$last" "$(ups)" 'everything else starts first, then Caddy'
assert_eq 1 "$(starts)" 'Caddy starts once'

# ---- an ordinary deployment ----
second=$(release ''); host "$second"
assert_rc 0 'an ordinary deployment succeeds'
assert_eq "$behind"$'\n'"$last" "$(ups)" 'in the same two steps'
assert_eq 1 "$(starts)" 'Caddy goes on running, although the release has another directory'
assert_eq 0 "$(refused)" 'so no visitor is left without an answer'
assert_contains "$DEPLOY_CALLS.visitors" 200 'control: the stand-in writes down what visitors get'
assert_eq '200 503 200' "$(uniq "$DEPLOY_CALLS.visitors" | paste -sd' ' -)" 'they get the former release, the page and the new release'
ended=$(grep -n ' stop -t 5 nginx$' "$DEPLOY_CALLS" | cut -d: -f1); [ -n "$ended" ] && [ "$ended" -lt "$(grep -n ' up -d --no-build --wait' "$DEPLOY_CALLS" | head -n 1 | cut -d: -f1)" ] && pass 'nginx ends first, while php and node still answer' || fail 'nginx does not end before the others'
# Control: the same without that step.
sed 's/^end_nginx() .*/end_nginx() { :; }/' "$T_ROOT/bin/deploy-host.sh" > "$repo/bin/deploy-host.sh"
host "$(release '')"
assert_contains "$DEPLOY_CALLS.visitors" hangs 'control: without it a request waits for programs that are gone'
cp "$T_ROOT/bin/deploy-host.sh" "$repo/bin/deploy-host.sh"
STUB_NEW_SERVICE=search host "$(release '')"
assert_contains "$DEPLOY_CALLS" ' nginx mailer search' 'a service that a release brings is started as well'
kept=$(starts); host "$(basename "$(readlink "$base/current")")"
assert_rc 0 'the same commit once more (deploy-admin.sh again)'
assert_eq "$kept 0" "$(starts) $(refused)" 'leaves Caddy alone'
assert_not_contains "$DEPLOY_CALLS" ' stop -t 5 nginx' 'and nginx as well: Compose replaces nothing'
assert_eq 200 "$(sort -u "$DEPLOY_CALLS.visitors")" 'so nobody notices it'
STUB_SETTINGS=changed host "$(basename "$(readlink "$base/current")")"
assert_contains "$DEPLOY_CALLS" ' stop -t 5 nginx' 'after a change of the .env containers are replaced, so nginx ends first'
assert_eq 0 "$(refused)" 'and nobody waits'
STUB_HASH_FAIL=1 STUB_SETTINGS=changed host "$(basename "$(readlink "$base/current")")"
assert_contains "$DEPLOY_CALLS" ' stop -t 5 nginx' 'when Compose does not say what it would replace nginx ends first as well'
assert_contains "$T_OUT" 'nobody can say whether a container changes' 'and the log says why'
host "$second" back
assert_rc 0 'the way back to a release that is still here'
assert_eq "$kept 0" "$(starts) $(refused)" 'leaves Caddy alone as well'
# Control: a release whose Compose file mounts its own Caddyfile, as before.
sed 's/\${CADDY_CONFIG_FILE:-\(.*\)}/\1/' "$T_ROOT/docker-compose.caddy.yml" > "$repo/docker-compose.caddy.yml"
host "$(release '')"
assert_eq "$((kept + 1)) 1" "$(starts) $(refused)" 'control: with the path of the release Caddy is replaced and a visitor gets no answer'
cp "$T_ROOT/docker-compose.caddy.yml" "$repo/docker-compose.caddy.yml"
good=$(release ''); host "$good"

# ---- a release with another Caddyfile ----
kept=$(starts); changed=$(release 'another rule'); host "$changed"
assert_rc 0 'a release with another Caddyfile succeeds'
assert_eq "$((kept + 1)) 1" "$(starts) $(refused)" 'Caddy is replaced once'
runs_with "$changed" && pass 'and runs with the new file' || fail 'Caddy runs with another file'
assert_eq "$last" "$(ups | tail -n 1)" 'as the last step, when everything behind it is healthy'
sum=$(shasum -a 256 < "$repo/docker/caddy/Caddyfile" | cut -d' ' -f1)
assert_eq "-rw-r--r-- $sum" "$(ls -l "$base/caddy/$sum" | cut -c1-10) $(shasum -a 256 < "$base/caddy/$sum" | cut -d' ' -f1)" 'the file lies in the stack directory under its checksum, and the container can read it'
# Somebody changes the file that Caddy has mounted.
echo '# changed by hand' >> "$base/caddy/$sum"; kept=$(starts); host "$changed"
assert_eq "$sum" "$(shasum -a 256 < "$base/caddy/$sum" | cut -d' ' -f1)" 'a file that was changed by hand is right again'
assert_eq $((kept + 1)) "$(starts)" 'and Caddy starts anew with it, although its path is the same'

# ---- the way back after a failure ----
kept=$(starts); STUB_HEALTH_FAIL=1 host "$(release '')"
assert_rc 1 'a release that does not pass its check is taken back'
assert_contains "$T_OUT" "Rollback restored $changed" 'the former one serves again'
assert_not_contains "$DEPLOY_CALLS" "curl tag=sha-${changed:0:12} --fail " 'a successful rollback behind maintenance needs no second check on the open site'
assert_eq "$kept 0" "$(starts) $(refused)" 'Caddy has not stopped for a moment'
assert_eq '--force-recreate --wait php worker media-worker node nginx' "$(ups | grep force)" 'the containers of the release are created anew, the database and the mail catcher are left alone'
: > "$DEPLOY_CALLS.fail-rollback-probe"
: > "$DEPLOY_CALLS.served"
STUB_HEALTH_FAIL=1 host "$(release '')"
assert_rc 1 'the candidate still fails when the first rollback probe cannot start'
assert_contains "$T_OUT" "Rollback restored $changed" 'the former release passes a fresh check'
assert_eq "$kept 0" "$(starts) $(refused)" 'a transient rollback probe failure leaves Caddy running'
assert_eq '200 503 200' "$(uniq "$DEPLOY_CALLS.visitors" | paste -sd' ' -)" 'maintenance stays up through the rollback probe retry'
assert_eq "sha-${changed:0:12}" "$(sort -u "$DEPLOY_CALLS.served")" 'only the former release served during the retry'
assert_eq 2 "$(grep -c -- '--entrypoint curl ' "$DEPLOY_CALLS")" 'the private rollback probe ran twice'
kept=$(starts); STUB_HEALTH_FAIL=1 host "$(release 'a rule that is taken back')"
assert_rc 1 'a release with another Caddyfile is taken back as well'
runs_with "$changed" && pass 'and Caddy has the former file again' || fail 'Caddy keeps the file of the failed release'
STUB_CADDY_START_FAIL=1 host "$(release 'a rule with which it does not start')"
assert_rc 1 'a Caddy that does not start ends the deployment'
assert_contains "$T_OUT" "Rollback restored $changed" 'the rollback brings the former one back'
runs_with "$changed" && pass 'with its file' || fail 'Caddy has another file'
STUB_SERVICES_FAIL=1 host "$(release '')"
assert_rc 1 'when Compose does not say which services there are, nothing is guessed'
assert_contains "$T_OUT" 'Cannot read which services this release has' 'and the log says so'
git -C "$repo" show "$changed:docker/caddy/Caddyfile" > "$repo/docker/caddy/Caddyfile"

# ---- networks: they can only be made anew without a container in them ----
kept=$(release ''); STUB_NETWORK=-changed host "$kept"
assert_rc 0 'a release that changes a network succeeds'
assert_eq '--wait'$'\n'"$last" "$(ups)" 'all containers are replaced in one step'
assert_contains "$T_OUT" 'so all containers are replaced together' 'and the log says what visitors meet'
STUB_NETWORK=-changed host "$(release '')"
assert_eq "$behind"$'\n'"$last" "$(ups)" 'the next one goes in two steps again'
mv "$base/.deploy-networks" "$T_DIR/networks-aside"; STUB_NETWORK=-changed host "$(release '')"
assert_eq '--wait'$'\n'"$last" "$(ups)" 'without the note, as after an update from v3.8, the networks are not known: once in one step'

# ---- a power failure while the new release is asked: "current" still names the one that passed its check, so the next attempt can go back to it ----
now=$(basename "$(readlink "$base/current")"); next=$(release '')
STUB_NETWORK=-changed STUB_KILL_HEALTH=1 host "$next"
assert_rc 137 'control: the deployment is killed at the health check'
assert_eq "$now" "$(basename "$(readlink "$base/current")")" 'the former release is still the current one'
STUB_NETWORK=-changed STUB_HEALTH_FAIL=1 host "$next"
assert_contains "$T_OUT" "Rollback restored $now" 'a repetition that fails goes back to it'
STUB_NETWORK=-changed STUB_KILL_HEALTH=1 host "$next"; STUB_NETWORK=-changed host "$next"
assert_rc 0 'a repetition that works ends with the new release'
STUB_NETWORK=-changed STUB_KILL_HEALTH=1 host "$now" back
assert_eq "$now" "$(basename "$(readlink "$base/current")")" 'a way back counts from its first container on: a person has decided it, and the release has run here before'
STUB_NETWORK=-changed host "$next"
STUB_NETWORK=-again STUB_KILL_HEALTH=1 host "$(release '')"
STUB_NETWORK=-changed host "$(release '')"
assert_eq '--wait'$'\n'"$last" "$(ups)" 'after a switch with new networks that was killed nobody knows how they are: all containers in one step'

# ---- a release that goes loses its name first ----
real_rm=$(command -v rm)
printf '#!/bin/bash\ncase "$*" in *.gone) echo "rm: no" >&2; exit 1 ;; esac\nexec %s "$@"\n' "$real_rm" > "$T_DIR/stubs/rm"; chmod +x "$T_DIR/stubs/rm"
for number in 1 2 3; do STUB_NETWORK=-changed host "$(release '')"; done
assert_rc 0 'the files of an old release cannot be removed'
assert_contains "$T_OUT" 'could not be removed' 'the log says so'
assert_eq 3 "$(ls "$base/releases" | grep -c .)" 'but no half release stands under the name of a commit'
"$real_rm" "$T_DIR/stubs/rm"; hash -r
STUB_NETWORK=-changed host "$(release '')"
assert_eq '' "$(find "$base/tmp" -name '*.gone')" 'the next deployment removes what was left'

# ---- the files of Caddy go with the releases ----
# What has another name than a release or a checksum is not from a deployment, and stays.
mkdir "$base/releases/by-hand"; echo canary > "$base/releases/by-hand/file"; touch -t 202001010000 "$base/releases/by-hand"; echo canary > "$base/caddy/Caddyfile.mine"
for number in 1 2 3 4; do STUB_NETWORK=-changed host "$(release "rule $number")"; assert_rc 0 "release $number with a rule of its own"; done
assert_not_contains "$T_OUT" 'could not be removed' 'nothing disturbs the clean-up'
assert_eq canarycanary "$(cat "$base/releases/by-hand/file" "$base/caddy/Caddyfile.mine" | tr -d '\n')" 'a folder and a file of somebody else are still there'
rm -r "$base/releases/by-hand" "$base/caddy/Caddyfile.mine"
assert_eq "$(for id in "$base"/releases/*; do shasum -a 256 < "$id/docker/caddy/Caddyfile" | cut -d' ' -f1; done | sort -u)" "$(ls "$base/caddy" | sort)" 'only the files of the releases that are still here are kept'
finish
