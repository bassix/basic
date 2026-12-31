#!/bin/bash
# The privileged wrapper (#2095): bin/deploy-root.sh fetches the commit itself, checks its origin before anything of a release runs, and
# trusts only what root owns. Real git against a local bare repository, stand-ins for sudo, flock and the host script; no host, no Docker.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${T_DIR:?}" "${base:?}" "${state:?}" "${etc:?}" "${account:?}" "${inst:?}"
branch_only=$(commit_on feature/open 'work that no gate has seen')
work_git checkout -q develop
commit_id() { printf "$1%.0s" $(seq 1 40); }
# snapshot <directory>: everything a refused request must leave alone: names, modes, link targets and contents.
snapshot() {
  (cd "$1" && find . -exec ls -ld {} + | awk '{ $2 = ""; $5 = ""; $6 = ""; $7 = ""; $8 = ""; print }'
    find . -type f -exec shasum {} +) | sort
}
refused_unchanged() { # $1 environment, $2 commit, $3 expected exit code, $4 text of the message, $5 description
  local directory="$T_DIR/services/acme-$1" before
  before=$(cd "$directory" && snapshot .)
  call "deploy $1 $2"
  assert_rc "$3" "$5"
  assert_contains "$T_ERR" "$4" "$5: the message is fixed"
  assert_eq '' "$(cat "$calls")" "$5: nothing of a release ran"
  assert_eq "$before" "$(cd "$directory" && snapshot .)" "$5: stack directory, releases and current are unchanged"
}
expected_trees=0
tree_equals_commit() { # $1 release directory, $2 commit, $3 description
  expected_trees=$((expected_trees + 1))
  local expected="$T_DIR/expected-$expected_trees"
  mkdir "$expected"
  "$STUB_REAL_GIT" -C "$server" archive "$2" | tar -xf - -C "$expected"
  run diff -r -x .deploy-version "$expected" "$1"
  assert_rc 0 "$3"
}

# ---- the installed copy differs from the shipped files only in the constants the test has to name ----
for file in deploy-root.sh deploy-receive.sh lib/deploy-root-config.sh lib/deploy-alphabets.sh lib/deploy-target.sh lib/env-value.sh lib/fs-probe.sh; do
  diff "$T_ROOT/bin/$file" "$inst/$file"
done > "$T_DIR/installed.diff"
# In the pipeline the tests run as root, so the required user is the shipped one there.
constants='CONFIG_ROOT REQUIRED_UID STATE_ROOT SUDO TRUSTED_OWNER_UIDS'; [ "$(id -u)" -ne 0 ] || constants='CONFIG_ROOT STATE_ROOT SUDO TRUSTED_OWNER_UIDS'
assert_eq "$constants" "$(sed -nE 's/^> ([A-Z_]+)=.*/\1/p' "$T_DIR/installed.diff" | sort | paste -sd' ' -)" 'the tested scripts are the shipped ones, apart from the constants that the test has to name'
assert_eq "$(printf '%s\n' $constants | wc -l | tr -d ' ')" "$(grep -c '^>' "$T_DIR/installed.diff")" 'and nothing else differs'

# ---- the caller: root through sudo, one line of input, no argument ----
root_call "deploy dev $sha"$'\n' "deploy dev $sha"
assert_rc 2 'an argument is refused'
for name in '' root 'a b' '../deploy-acme' Deploy-Acme "$(printf 'a%.0s' $(seq 1 33))"; do
  with_stub account "$name" root_call "deploy dev $sha"$'\n'
  assert_rc 2 "an account named '${name:0:20}' is refused"
done
with_stub account deploy-other root_call "deploy dev $sha"$'\n'
assert_rc 2 'an account without a configuration is refused'
assert_contains "$T_ERR" 'no configuration for the account deploy-other' 'the refusal names the account that sudo reported'
for input in '' $'\n' "deploy dev $sha extra"$'\n' "deploy prod $sha"$'\n' "deploy stage $sha"$'\n' "deploy stage $sha site-v1.0.0"$'\n' "deploy prod $sha v1.0.0"$'\n' "deploy prod $sha site-v1.0.0 x"$'\n' "receive dev $sha"$'\n' "deploy dev $sha;touch $canary"$'\n' "$(printf 'x%.0s' $(seq 1 5000))" $'hello \n' $'\x01hello\n'; do
  root_call "$input"
  assert_rc 2 "standard input is checked again by the wrapper: '$(printf '%s' "${input:0:24}" | tr -c '[:print:]' '?')'"
  assert_eq '' "$(cat "$calls")" 'nothing ran for it'
done
root_call "deploy dev $sha"$'\n'"touch $canary"$'\n'
assert_rc 0 'only the first line is read'
assert_eq '' "$(cat "$calls.stdin")" 'what follows it is out of reach for the release as well'
assert_eq held "$(cat "$calls.lock")" 'the host script holds the lock itself: a killed wrapper does not let a second deployment in'
assert_eq drwx------ "$(ls -ld "$state/acme-dev/mirror.git" | cut -c1-10)" 'nobody else on the host reads the mirror of a private repository'
# Nobody listens any more while the release is being deployed (#2095): the wrapper goes to its end and remembers the result.
lost=$(commit_on develop 'a release that nobody watches')
mkfifo "$T_DIR/connection"
cat "$T_DIR/connection" > /dev/null & echo $! > "$stubstate/listener"; disown $!
root_call_into() { env -i PATH=/usr/bin:/bin SUDO_USER="$account" bash "$inst/deploy-root.sh" < <(printf 'deploy dev %s\n' "$1") > "$2" 2>&1; }
T_RC=0; root_call_into "$lost" "$T_DIR/connection" || T_RC=$?
rm -f "$stubstate/listener"
assert_rc 0 'a connection that ends during the deployment does not end the wrapper'
assert_eq "$lost develop" "$(cat "$state/acme-dev/deployed")" 'the result is written down'
call "deploy dev $lost"
assert_contains "$T_OUT" 'already running' 'so the repeated job finds the release and makes no second backup'
work_git reset -q --hard "$sha"; work_git push -q -f "$server" "$sha:refs/heads/develop"
rm -rf "$state/acme-dev" "$base/releases" "$base/current"
root_call "deploy dev $sha"$'\n'
# An administrator who forgets the empty string in sudoers lets the caller pass the word of the second start.
for setting in "PATH=$T_DIR/evil:/usr/bin:/bin" 'BASH_ENV=/dev/null' 'GIT_SSH_COMMAND=touch'; do
  : > "$calls"
  run env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin SUDO_USER="$account" "$setting" /bin/bash -p "$inst/deploy-root.sh" --restarted < <(printf 'deploy dev %s\n' "$sha")
  assert_rc 2 "the second start with ${setting%%=*} of the caller is refused"
  assert_eq '' "$(cat "$calls")" "nothing ran with ${setting%%=*} of the caller"
done
root_call "deploy dev $sha"$'\n' --restarted --restarted
assert_rc 2 'the word of the second start and another argument are refused'
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'what follows the first line is never executed'
if [ "$(id -u)" -ne 0 ]; then
  run env -i PATH=/usr/bin:/bin SUDO_USER="$account" bash "$T_ROOT/bin/deploy-root.sh" < <(printf 'hello\n')
  assert_rc 2 'the shipped script refuses a caller that is not root'
fi

# ---- the configuration: data, from files that only root can write ----
conf="$etc/$account/dev.conf"
change_conf() { sed -e "$1" "$conf" > "$T_DIR/changed.conf"; cat "$T_DIR/changed.conf" > "$conf"; } # $1 sed expression
conf_refused() { # $1 expected exit code, $2 description
  call "deploy dev $sha"
  assert_rc "$1" "$2"
  assert_eq '' "$(cat "$calls")" "$2: nothing ran"
}
chmod 666 "$conf"; conf_refused 2 'a configuration that others can write is refused'; chmod 644 "$conf"
chmod 775 "$etc/$account"; conf_refused 2 'a configuration directory that a group can write is refused'; chmod 755 "$etc/$account"
mv "$conf" "$T_DIR/real.conf"; ln -s "$T_DIR/real.conf" "$conf"; conf_refused 2 'a configuration that is a link is refused'; mv -f "$T_DIR/real.conf" "$conf"
for line in 'PRIVILEGED=/x' 'COMMAND=touch' "BASE2=/x;touch $canary" 'ENV=stage' 'no-assignment' 'KEEP=4'; do
  write_conf dev "$line"; conf_refused 1 "the further configuration line '$line' is refused"
done
write_conf dev; change_conf 's/^ENV=.*/ENV=stage/'; conf_refused 1 'the name of the file and its environment must agree'
write_conf dev; change_conf 's/^KEEP=.*/KEEP=007/'; conf_refused 1 'a number with leading zeros is refused'
write_conf dev; change_conf 's/^STACK=.*/STACK=basic-dev/; s#^BASE=.*#BASE=/srv/basic-dev#'; conf_refused 1 'the starter stack is refused for a foreign repository'
write_conf dev; change_conf 's#^REPOSITORY_URL=.*#REPOSITORY_URL=https://user:secret@git.example.invalid/acme/site.git#'; conf_refused 1 'a credential in the address is refused'
for bad in '/usr/bin:.' '/usr/bin:' 'usr/bin' '/usr/bin:/nonexistent-2069'; do
  write_conf dev; change_conf "s|^PATH=.*|PATH=$bad|"; conf_refused 1 "PATH=$bad is refused"
done
write_conf dev
chmod 777 "$inst/home"; conf_refused 2 'an installation whose home others can write is refused'; chmod 755 "$inst/home"
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'no configuration value was executed'

# ---- the directories: nothing the account could have written steers root ----
chmod 775 "$base"; conf_refused 2 'a stack directory that a group can write is refused'; chmod 755 "$base"
chmod 1777 "$base"; conf_refused 2 'a stack directory in which others can create files is refused, sticky or not'; chmod 755 "$base"
mv "$base/.env" "$T_DIR/outside.env"; conf_refused 2 'a stack without .env is refused'
ln -s "$T_DIR/outside.env" "$base/.env"; conf_refused 2 'an .env that is a link is refused'; mv -f "$T_DIR/outside.env" "$base/.env"
chmod 660 "$base/.env"; conf_refused 2 'an .env that a group can write is refused'; chmod 600 "$base/.env"
chmod 644 "$base/.env"; conf_refused 2 'an .env that everybody can read is refused'
assert_contains "$T_ERR" 'chmod 600' 'the message says what to do'; chmod 600 "$base/.env"
cp "$base/.env" "$T_DIR/good.env"
data_path() { cat "$T_DIR/good.env" > "$base/.env"; printf '%s\n' "$1" >> "$base/.env"; } # $1 line of the .env
mkdir -p "$T_DIR/shared/open" "$T_DIR/shared/closed/media"; chmod 777 "$T_DIR/shared/open"; ln -s /etc "$T_DIR/shared/closed/link"
for line in "MEDIA_VOLUME_PATH=$T_DIR/shared/open/media" "MAIL_VOLUME_PATH=$T_DIR/shared/closed/link" "MAIL_VOLUME_PATH=\"$T_DIR/shared/open/mail\"" \
  'MEDIA_VOLUME_PATH=../elsewhere' "MEDIA_VOLUME_PATH=$T_DIR/shared/closed/link/media" 'MEDIA_VOLUME_PATH=./a b'; do
  data_path "$line"; conf_refused 2 "a data folder that somebody else can exchange is refused (${line##*/})"
done
# Every form of a line that the deployment understands is checked: both use the one parser (bin/lib/env-value.sh).
for line in "export MEDIA_VOLUME_PATH=$T_DIR/shared/open/media" "   MEDIA_VOLUME_PATH=$T_DIR/shared/open/media" "	export  MAIL_VOLUME_PATH='$T_DIR/shared/open/mail'" \
  "MEDIA_VOLUME_PATH=$T_DIR/shared/open/media # the large disk" "MEDIA_VOLUME_PATH=$T_DIR/shared/open/media"$'\r'; do
  data_path "$line"
  read_by_deployment=$(cd "$T_ROOT" && ENV_FILE='' && . bin/_project.sh && ENV_FILE="$base/.env" && env_get "$(printf '%s' "$line" | grep -oE 'M[A-Z]+_VOLUME_PATH')")
  case "$read_by_deployment" in "$T_DIR"/shared/open/m*) ;; *) fail "control: the deployment reads '$read_by_deployment'" ;; esac
  conf_refused 2 "the same in another form is refused ($(printf '%s' "${line%%=*}" | tr '\t' ' ')${line##*/media})"
done
data_path "MEDIA_VOLUME_PATH=$T_DIR/shared/closed/media"
call "deploy dev $sha"
assert_rc 0 'a data folder below directories of root is accepted'
cat "$T_DIR/good.env" > "$base/.env"
mv "$base/releases" "$T_DIR/outside-releases"; ln -s "$T_DIR/outside-releases" "$base/releases"
conf_refused 2 'a releases directory that is a link is refused'
unlink "$base/releases"; mv "$T_DIR/outside-releases" "$base/releases"
chmod 777 "$state"; conf_refused 2 'a state directory that others can write is refused'; chmod 755 "$state"
with_stub flock_busy 1 call "deploy dev $sha"
assert_rc 1 'a second deployment at the same time is refused'
assert_contains "$T_ERR" 'another deployment holds the lock' 'the lock is named'
assert_contains "$T_ERR" 'Waiting up to 60 seconds for another deployment' 'the request announces the wait'
for work_kind in migration backup; do
  echo "$work_kind" > "$state/acme-dev/progress"
  with_stub flock_busy 1 call "deploy dev $sha"
  assert_eq 1 "$(grep -c "Waiting up to 60 seconds for .*$work_kind" "$T_ERR")" "one line names the $work_kind"
done
assert_contains "$stubstate/flock-calls" '-w 60 9' 'a deployment waits a minute for a request that holds it for moments'
[ -f "$state/acme-dev/lock" ] && [ ! -e "$base/tmp/deploy.lock" ] && pass 'the lock lives in the state directory of root' || fail 'the lock is not in the state directory'

# ---- a production that was set up by hand has no prod.conf, and dev does not belong beside it either ----
stub_set containers $'aa11 shop-live prod\nbb22 acme-dev staging\ncc33 shop-stage staging\n'
call "deploy dev $sha"
assert_rc 2 'dev beside a production that somebody set up by hand is refused'
assert_contains "$T_ERR" 'this host carries the production stack shop-live' 'with its name'
assert_eq '' "$(cat "$calls")" 'before anything ran'
mkdir -p "$etc/accepted"; printf 'STACK=other-live\nPRODUCTION_SHARES_HOST=yes\n' > "$etc/accepted/prod.conf"
call "deploy dev $sha"
assert_rc 2 'the accepted risk of another stack does not count'
printf 'STACK=shop-live\nPRODUCTION_SHARES_HOST=yes\n' > "$etc/accepted/prod.conf"
call "deploy dev $sha"
assert_rc 0 'the word of the operator for this stack does'
rm -r "$etc/accepted"
with_stub docker_rc 1 call "deploy dev $sha"
assert_rc 1 'a Docker daemon that does not answer proves nothing'
stub_reset

# ---- dev: the head of develop, nothing else (a fresh stack) ----
mv "$base" "$T_DIR/used-stack"; mv "$state/acme-dev" "$T_DIR/used-state"; write_conf dev
again() { rm -f "$state/acme-$1/deployed"; } # as after a deployment that failed: the same commit may be deployed again
call "deploy dev $sha"
assert_rc 0 'the first deployment of the head of develop succeeds'
assert_eq "host-script $base $sha https://127.0.0.1:10310 3 develop dev $REPOSITORY_URL acme-dev 10300 10310 acme/site verified" "$(cat "$calls")" \
  'the host script gets the target of the configuration and the word that the origin is verified'
tree_equals_commit "$base/releases/$sha" "$sha" 'the release equals the tree of the commit on the Git server'
assert_eq drwxr-xr-x "$(ls -ld "$base/releases/$sha" | cut -c1-10)" 'containers can read the release directory in spite of the private mask'
assert_eq -rw-r--r-- "$(ls -l "$base/releases/$sha/docker/compose.yml" | cut -c1-10)" 'containers can read the files of the release'
# A stolen key repeats the request: no backup, so no older backup is ever pushed out, and no lock on uploads (R-95-90).
ran=0
for repetition in $(seq 1 20); do call "deploy dev $sha"; [ "$T_RC" -eq 0 ] && [ ! -s "$calls" ] || ran=$((ran + 1)); done
assert_eq 0 "$ran" 'twenty repeated requests for the running release start nothing at all'
assert_contains "$T_OUT" "already running: $sha (develop); nothing was done" 'and the job says why'
again dev
call "deploy dev $sha"
assert_contains "$calls" "$sha" 'control: without a completed deployment the same request deploys'
refused_unchanged dev "$branch_only" 2 'the commit is not the head of develop' 'a commit that is only on a branch'
refused_unchanged dev "$(commit_id a)" 2 'the commit is not the head of develop' 'a commit the repository does not know'
call "deploy dev $first"
assert_rc 0 'an older commit of develop is skipped'
assert_eq 'skipped: newer deploy exists' "$(cat "$T_OUT")" 'the skip is reported as before'
assert_eq '' "$(cat "$calls")" 'a skipped commit starts nothing'
stub_set fetch_rc 1
refused_unchanged dev "$sha" 1 'cannot fetch from the Git server' 'a Git server that cannot be reached'
assert_not_contains "$T_ERR" secret-detail-of-the-server 'the message of git, which can name the server, stays private'
stub_reset
# A release directory with the right name that the wrapper did not create, as a stolen key could leave it under the former set-up.
third=$(commit_on develop 'third release')
plant() { # $1 commit: a tampered release that would betray itself
  local target="$base/releases/$1"
  [ ! -d "$target" ] || mv "$target" "$T_DIR/replaced-$1"
  mkdir -p "$target/bin"
  printf '#!/bin/bash\n# Deployment freshness guard v1.\ntouch "%s"\n' "$canary" > "$target/bin/deploy-host.sh"
  echo 'services: { php: { privileged: true } }' > "$target/docker-compose.yaml"
  echo 'evil;version' > "$target/.deploy-version"
}
plant "$third"
plant "$sha"; rm -f "$state/acme-dev/releases/$sha"
call "deploy dev $third"
assert_rc 0 'the next head deploys although a tampered release waits under its name'
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'the tampered host script never ran'
tree_equals_commit "$base/releases/$third" "$third" 'the tampered release was replaced by the tree of the commit'
tree_equals_commit "$base/releases/$sha" "$sha" 'the running release, the rollback candidate, was created again from the mirror as well'
assert_eq develop "$(cat "$base/releases/$sha/.deploy-version")" 'its version is derived, not taken over'
: > "$base/releases/$third/marker-of-the-build"
again dev
call "deploy dev $third"
assert_file "$base/releases/$third/marker-of-the-build" 'a release the wrapper created itself is used again by a rerun'
rm "$base/releases/$third/marker-of-the-build"
mv "$base/releases/$sha" "$T_DIR/removed-by-retention"
again dev
call "deploy dev $third"
[ ! -e "$state/acme-dev/releases/$sha" ] && pass 'the mark of a removed release is removed too' || fail 'a stale mark would trust a later directory of that name'
# The running release was unpacked by the former set-up and is deployed again: replaced by the tree of the commit, version kept.
plant "$third"; rm -f "$state/acme-dev/releases/$third"
stub_set archive_rc 1
call "deploy dev $third"
assert_rc 1 'a release that cannot be unpacked fails'
assert_file "$base/releases/$third/docker-compose.yaml" 'the directory of the running release stays until the new one is complete'
stub_reset
for site in 'not closed for maintenance. Check the address' closed; do
  [ "$site" != closed ] || touch "$base/.deploy-maintenance"
  with_stub deploy_rc kill call "deploy dev $third"
  assert_rc 1 "SIGKILL with the site $site"
  assert_eq "Deployment interrupted. Site $site. The database may have changed. Run bin/deploy.sh dev $third" "$(tail -n 1 "$T_ERR")" 'last line gives status and next command'
  assert_not_contains "$T_ERR" 'Killed' 'no raw shell diagnostic'
  assert_not_contains "$T_ERR" '.env' 'no settings path'
  rm -f "$base/.deploy-maintenance"
done
for code in 255 2 137; do # of a migration, for example
  with_stub deploy_rc "$code" call "deploy dev $third"
  assert_rc 1 "a deployment that ends with $code: 1 leaves the host, 2 means refused and 255 is the one of ssh"
done
with_stub deploy_rc 1 call "deploy dev $third"
assert_rc 1 'control: the deployment itself fails after the exchange'
tree_equals_commit "$base/releases/$third" "$third" 'the running release now is the tree of the commit'
assert_eq develop "$(cat "$base/releases/$third/.deploy-version" 2>/dev/null)" 'its version is recorded before the deployment, for a rollback to itself'
assert_eq missing "$([ -e "$canary" ] && echo present || echo missing)" 'the script it held before never ran'
assert_eq '' "$(cat "$state/acme-dev/deployed")" 'a failed deployment is not recorded, so it can be repeated'
# A power failure between the two steps of the exchange: the directory that the containers mount is back before anything else happens.
mv "$base/releases/$third" "$base/releases/.$third.old"
mkdir "$base/releases/.$(commit_id c).old" "$base/releases/$(commit_id c)" "$base/releases/.strange.old"
call "deploy dev $third"
assert_rc 0 'a deployment after an interrupted exchange succeeds'
tree_equals_commit "$base/releases/$third" "$third" 'the release that had stepped aside is back'
assert_eq ".strange.old" "$(ls -A "$base/releases" | grep '^\.' | paste -sd' ' -)" 'no copy remains, and nothing else is touched'
rmdir "$base/releases/.strange.old"
# Only a request that is accepted finishes it. Whatever is refused, skipped or fails before that finds the stack and leaves it as it was.
again dev
interrupted() { [ ! -d "$base/releases/$third" ] || mv "$base/releases/$third" "$base/releases/.$third.old"; mkdir -p "$base/tmp"; echo left > "$base/tmp/left-behind"; }
interrupted; stub_set fetch_rc 1; refused_unchanged dev "$third" 1 'cannot fetch from the Git server' 'an interrupted exchange, and the Git server cannot be reached'; stub_reset
interrupted; refused_unchanged dev "$branch_only" 2 'the commit is not the head of develop' 'an interrupted exchange, and a commit that is only on a branch'
interrupted; before=$(snapshot "$base"); call "deploy dev $first"
assert_eq "0 skipped: newer deploy exists" "$T_RC $(cat "$T_OUT")" 'an interrupted exchange, and an older commit is skipped'
assert_eq "$before" "$(snapshot "$base")" 'a skipped commit leaves the stack as it was'
ln -sfn "$base/releases/$sha" "$base/current"; printf '%s\nend\n' "$third" > "$state/acme-dev/left"
interrupted; refused_unchanged dev "$third" 2 'an administrator went back from this release' 'an interrupted exchange, and a release that an administrator left'
mv "$state/acme-dev/left" "$T_DIR/left-aside"; ln -sfn "$base/releases/$(commit_id b)" "$base/current"
interrupted; refused_unchanged dev "$third" 2 'the running release is not in the history' 'an interrupted exchange, and an unknown running release'
ln -sfn "$base/releases/$third" "$base/current"
interrupted; call "deploy dev $third"
assert_rc 0 'the accepted request finishes the exchange'
tree_equals_commit "$base/releases/$third" "$third" 'and the directory of the running release is back'
ln -s "$T_DIR/outside-victim" "$base/tmp/caddy-ca.crt"
call "deploy dev $third"
assert_eq '' "$(cat "$calls.tmp")" 'a link that somebody left in tmp is gone before a release writes there'
# A running release that the repository does not know: the rollback candidate cannot be verified.
fourth=$(commit_on develop 'fourth release')
ln -sfn "$base/releases/$(commit_id b)" "$base/current"
refused_unchanged dev "$fourth" 2 'the running release is not in the history' 'an unknown running release'
ln -sfn /etc "$base/current"
refused_unchanged dev "$fourth" 2 'current is not a link to a release' 'a current link that leaves the stack'
ln -sfn "$base/releases/$third" "$base/current"

# What a former owner left in the places of root: the wrapper refuses before anything is fetched, and nothing behind a link changes.
mkdir -m 700 "$T_DIR/foreign"; echo untouched > "$T_DIR/foreign/file"
for place in logs caddy tmp releases .env .work-lock .deploy-maintenance .deploy-maintenance.next .deploy-environment .deploy-first .deploy-networks; do
  [ ! -e "$base/$place" ] || mv "$base/$place" "$T_DIR/kept-place"
  case "$place" in logs|caddy|tmp|releases) ln -s "$T_DIR/foreign" "$base/$place" ;; *) ln -s "$T_DIR/foreign/file" "$base/$place" ;; esac
  refused_unchanged dev "$fourth" 2 "$place is not what a deployment makes there: it is a link" "a link at $place"
  assert_eq 'file untouched' "$(ls -A "$T_DIR/foreign") $(cat "$T_DIR/foreign/file")" "a link at $place: what it leads to is untouched"
  mv "$base/$place" "$(mktemp -d "$T_DIR/aside.XXXXXX")/"
  [ ! -e "$T_DIR/kept-place" ] || mv "$T_DIR/kept-place" "$base/$place"
done

# A commit whose host script is a link: root runs only a file of the release.
work_git mv bin/deploy-host.sh bin/real-host.sh; ln -s real-host.sh "$work/bin/deploy-host.sh"
linked=$(commit_on develop 'the host script is a link')
call "deploy dev $linked"
assert_rc 1 'a host script that is a link is refused'
assert_contains "$T_ERR" 'is not a release of this project' 'the message names the script'
assert_eq '' "$(cat "$calls")" 'and it did not run'
work_git rm -q -f bin/deploy-host.sh; work_git mv bin/real-host.sh bin/deploy-host.sh
fourth=$(commit_on develop 'fourth release again')
# An administrator went back: the key does not bring the release back that was just left.
printf '%s\nend\n' "$fourth" > "$state/acme-dev/left"
refused_unchanged dev "$fourth" 2 'an administrator went back from this release' 'the release that an administrator left'
# The stack was set up again: the note is there, but nothing runs. It names another release and is in nobody's way.
mv "$base/current" "$T_DIR/current-aside"; printf '%s\nend\n' "$(commit_id d)" > "$state/acme-dev/left"
call "deploy dev $fourth"
assert_rc 0 'a note about another release does not stop a first deployment'
[ ! -e "$state/acme-dev/left" ] && pass 'and ends with it' || fail 'the note stays'

# ---- damaged objects: the fetch checks what it receives ----
bad_blob=$(printf 'x' | work_git hash-object -w --stdin)
bad_tree=$(printf '100644 blob %s\t.git\n' "$bad_blob" | work_git mktree 2>/dev/null)
if [ -n "$bad_tree" ]; then
  bad_commit=$(work_git commit-tree "$bad_tree" -p "$fourth" -m 'a tree git must refuse')
  work_git push -q "$server" "$bad_commit:refs/heads/develop" 2>/dev/null
  assert_eq "$bad_commit" "$("$STUB_REAL_GIT" -C "$server" rev-parse refs/heads/develop)" 'control: the server holds the forbidden object as the head of develop'
  refused_unchanged dev "$bad_commit" 1 'damaged objects' 'a commit with a forbidden object'
  work_git push -q -f "$server" "$fourth:refs/heads/develop"
else
  fail 'the forbidden tree could not be written: the object check was not tested'
fi

# ---- the read credential: root-only file, for the configured host only, never in an argument, a message or the release ----
secret_file="$etc/acme.credentials"
(umask 077; printf 'username=reader\npassword=credential-canary\n' > "$secret_file")
write_conf dev "CREDENTIALS=$secret_file"
: > "$stubstate/fetches"
call "deploy dev $fourth"
assert_rc 0 'a private repository is read with the credential of the host'
assert_contains "$stubstate/fetches" 'credential.https://git.example.invalid.helper=' 'the credential is offered to the configured host only'
for option in protocol.allow=never http.followRedirects=false fetch.fsckObjects=true core.hooksPath=/dev/null; do
  assert_contains "$stubstate/fetches" "$option" "the fetch runs with $option"
done
helper=$(sed -nE 's/.*credential\.https:\/\/git\.example\.invalid\.helper=!(f\(\) \{.*\}; f) .*/\1/p' "$stubstate/fetches" | tail -n 1)
assert_eq $'username=reader\npassword=credential-canary' "$(sh -c "$helper get")" 'the helper hands out the two lines when git asks'
sh -c "$helper erase" </dev/null
assert_contains "$secret_file" credential-canary 'a rejected credential is not erased by git'
if grep -rqF credential-canary "$T_OUT" "$T_ERR" "$calls" "$calls.env" "$stubstate" "$state" "$base"; then fail 'the credential leaked'
else pass 'the credential appears in no argument, message, environment, mirror or release'; fi
# Rotation: the server takes the new token only. The old one changes nothing, and the exchanged file counts from the next request on.
stub_set server_token rotated-canary
again dev
refused_unchanged dev "$fourth" 1 'cannot fetch from the Git server' 'the withdrawn token of a rotated credential'
printf 'username=reader\npassword=rotated-canary\n' > "$secret_file"
call "deploy dev $fourth"
assert_rc 0 'the exchanged token works with the next request'
assert_contains "$calls" "$fourth" 'and the release is deployed'
stub_reset
chmod 640 "$secret_file"; conf_refused 1 'a credential file that a group can read is refused'; chmod 600 "$secret_file"
echo 'extra=1' >> "$secret_file"; conf_refused 1 'a credential file with another line is refused'
assert_not_contains "$T_ERR" credential-canary 'the refusal does not show the file'
write_conf dev

# ---- stage: the highest release tag, on main, and never a step back ----
write_conf stage
stage="$T_DIR/services/acme-stage"
merge_to_main "$third"
tag v1.0.0 "$first"
tag v1.1.0 "$sha"
call "deploy stage $sha v1.1.0"
assert_rc 0 'stage deploys the commit of the highest release tag'
assert_contains "$calls" " 1.1.0 stage " 'the version comes from the tag, without its v'
call "deploy stage $first v1.0.0"
assert_rc 0 'an older release of stage is skipped'
assert_eq 'skipped: newer deploy exists' "$(cat "$T_OUT")" 'the skip of stage is reported'
refused_unchanged stage "$third v1.1.0" 2 'the requested tag does not name this commit' 'a commit of main with the tag of another one'
refused_unchanged stage "$third v1.2.0" 2 'the requested tag does not name this commit' 'a commit of main with a tag that does not exist'
tag v9.0.0 "$first"
refused_unchanged stage "$first v9.0.0" 2 'does not contain the running release' 'a higher version tag on an older commit of main'
untag v9.0.0
tag v1.2.0 "$branch_only"
refused_unchanged stage "$branch_only v1.2.0" 2 'the commit is not on main' 'a tag on a commit that is not on main'
untag v1.2.0
tag v1.10.0 "$third"; tag v1.9.0 "$sha"; tag v2.0.0-rc.1 "$first"
# Tags of another form can be pushed by any writer. Their objects never reach the host, and a forbidden one does not stop stage.
filler=$(printf 'filler of a writer' | work_git hash-object -w --stdin)
tag v-anything "$filler"
work_git push -q "$server" "$bad_commit:refs/tags/v-broken" 2>/dev/null
assert_eq "$bad_commit" "$("$STUB_REAL_GIT" -C "$server" rev-parse refs/tags/v-broken)" 'control: the server holds a tag on a forbidden object'
call "deploy stage $third v1.10.0"
assert_rc 0 'versions are compared by number, prereleases do not count, deleted tags are forgotten'
assert_contains "$calls" ' 1.10.0 stage ' 'the numerically highest tag decides'
run "$STUB_REAL_GIT" -C "$state/acme-stage/mirror.git" cat-file -e "$filler"
[ "$T_RC" -ne 0 ] && pass 'the object of a foreign tag is not in the mirror' || fail 'a writer can fill the disk of the host with tags'
assert_eq refs/heads/main "$("$STUB_REAL_GIT" -C "$state/acme-stage/mirror.git" for-each-ref --format='%(refname)')" 'the mirror holds main and nothing else'
tag v1.10.1 "$third"
call "deploy stage $third v1.10.0"
assert_eq 'skipped: newer deploy exists' "$(cat "$T_OUT")" 'two tags on one commit: the run of the older tag is skipped'
assert_eq '' "$(cat "$calls")" 'and starts nothing'
call "deploy stage $third v1.10.1"
assert_contains "$calls" ' 1.10.1 stage ' 'a new tag on the running commit is a release: the site reports the new version'
call "deploy prod $third site-v1.0.0"
assert_rc 2 'an account has only the environments its administrator configured'

# ---- prod: the project's own tags, an older one is an error, and an account of its own ----
write_conf prod
tag site-v1.0.0 "$sha"
refused_unchanged prod "$sha site-v1.0.0" 2 'production needs an account and a key of its own' 'production beside dev and stage in one account'
refused_unchanged dev "$fourth" 2 'production needs an account and a key of its own' 'dev beside production in one account'
mkdir "$etc/deploy-live"; mv "$etc/$account/prod.conf" "$etc/deploy-live/"
account=deploy-live; stub_reset
live="$T_DIR/services/acme-prod"
# Production has a host of its own: whoever can deploy dev controls everything on it (R-95-91).
refused_unchanged prod "$sha site-v1.0.0" 2 'production needs a host of its own' 'production beside the dev target of another account'
assert_contains "$T_ERR" 'PRODUCTION_SHARES_HOST=yes' 'the refusal names the switch'
mkdir "$T_DIR/other-installation"; mv "$etc/deploy-acme" "$T_DIR/other-installation/"
refused_unchanged prod "$sha site-v1.0.0" 2 'production needs a host of its own' 'production beside a dev target of another installation'
mv "$T_DIR/other-installation/deploy-acme" "$T_DIR/parked"
stub_set containers $'aa11 acme-prod prod\nbb22 shop-stage staging\n'
refused_unchanged prod "$sha site-v1.0.0" 2 'the stack shop-stage for dev or stage' 'production beside a stage stack of an older set-up'
if grep -rqF secret-of-a-container "$T_OUT" "$T_ERR" "$state"; then fail 'a secret of a container leaked'; else pass 'no secret of the container is shown'; fi
stub_set docker_rc 1
refused_unchanged prod "$sha site-v1.0.0" 1 'cannot list the containers of this host' 'a Docker daemon that does not answer'
stub_reset
stub_set containers $'aa11 acme-prod prod\ncc33 other-shop prod\ndd44 acme-prod staging\n'
call "deploy prod $sha site-v1.0.0"
assert_rc 0 'another production and the containers of the stack itself are no reason to refuse'
rm -f "$state/acme-prod/deployed"
mv "$T_DIR/parked" "$etc/deploy-acme"
account=deploy-acme; stub_reset
refused_unchanged dev "$fourth" 2 'this host carries a production stack' 'dev beside production'
account=deploy-live; stub_reset
printf 'PRODUCTION_SHARES_HOST=maybe\n' >> "$etc/deploy-live/prod.conf"
call "deploy prod $sha site-v1.0.0"
assert_rc 1 'the switch has one value only'
write_conf_line() { grep -v '^PRODUCTION_SHARES_HOST=' "$etc/deploy-live/prod.conf" > "$T_DIR/changed.conf"; printf '%s\n' "$1" >> "$T_DIR/changed.conf"; cat "$T_DIR/changed.conf" > "$etc/deploy-live/prod.conf"; }
write_conf_line PRODUCTION_SHARES_HOST=yes
account=deploy-acme; stub_reset
call "deploy dev $fourth"
assert_rc 0 'with the switch of the operator dev deploys beside production'
account=deploy-live; stub_reset
call "deploy prod $sha site-v1.0.0"
assert_rc 0 'production deploys the commit of the newest project tag'
assert_contains "$T_OUT" 'production shares this host with dev or stage' 'every deployment repeats that the risk was accepted'
assert_contains "$calls" " site-v1.0.0 prod " 'the version of production is the whole tag'
refused_unchanged prod "$third site-v1.10.0" 2 'the requested tag does not name this commit' 'the starter tag v1.10.0 is no release of the project'
tag site-v1.1.0 "$third"
refused_unchanged prod "$sha site-v1.0.0" 2 'the approved tag is not the newest project tag' 'an approved older project tag'
refused_unchanged prod "$sha site-v1.1.0" 2 'the requested tag does not name this commit' 'the newest project tag with another commit'
# Two tags on one commit: the approval counts for one release, not for the commit (review of #2717).
tag site-v1.1.1 "$third"
refused_unchanged prod "$third site-v1.1.0" 2 'the approved tag is not the newest project tag' 'the approval of the older of two tags on one commit'
untag site-v1.1.1
work_git tag site-v1.1.2 "$third"; work_git push -q "$server" refs/tags/site-v1.1.2
refused_unchanged prod "$third site-v1.1.2" 2 'the approved tag is not annotated' 'a project tag without author, date and message'
untag site-v1.1.2
rm -f "$state/acme-prod/releases/$sha"
call "deploy prod $third site-v1.1.0"
assert_rc 0 'the next project release deploys'
assert_eq site-v1.0.0 "$(cat "$live/releases/$sha/.deploy-version")" 'the version of the rollback candidate comes from its project tag'
tag site-v1.2.0 "$sha"
refused_unchanged prod "$sha site-v1.2.0" 2 'does not contain the running release' 'a new project tag on an older commit'
untag site-v1.2.0
rm -f "$state/acme-prod/deployed"
with_stub deploy_rc 1 call "deploy prod $third site-v1.1.0"
assert_rc 1 'a failed deployment stays failed'
assert_not_contains "$calls.env" synthetic-host-secret 'no secret of the host environment reaches the environment of the release'
finish
