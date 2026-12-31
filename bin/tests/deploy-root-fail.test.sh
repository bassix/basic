#!/bin/bash
# bin/deploy-root.sh, the only program of the deployment key that runs as root (#2095): every call of a tool fails once. A request that is right either
# ends with the release or with an error and a message. A request that has to be refused never starts a deployment, whatever fails: a check that could
# not look is no check that found nothing. The real scripts run with real git against the bare repository of the fixture.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${T_DIR:?}" "${state:?}" "${stubstate:?}"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"

# keep <name>: the host as it is now; again <name>: the host as it was.
keep() { mkdir -p "$T_DIR/kept/$1"; cp -Rp "$T_DIR/services" "$state" "$etc" "$stubstate" "$T_DIR/kept/$1/"; }
again() {
  rm -rf "${T_DIR:?}/services" "${state:?}" "${etc:?}" "${stubstate:?}"
  cp -Rp "$T_DIR/kept/$kept/." "$T_DIR/"
}
request() { call "$asked"; }
# 142: the time limit of the frame has ended the run, which it reports itself (fail-once.sh).
known_code() { case "$T_RC" in 0|1|142) ;; 2) grep -q 'refused: ' "$T_ERR" || echo 'exit 2 without a refusal' ;; *) echo "exit code $T_RC leaves the host" ;; esac; }
deployed() { # what is wrong after a request that is right: $wanted <commit> <version>, $before what ran
  local now; now=$(readlink "$stack/current" 2>/dev/null)
  if [ "$T_RC" = 0 ]; then
    [ "$now" = "$stack/releases/${wanted% *}" ] || echo 'success, but the release does not run'
    [ "$(cat "$state/${stack##*/}/deployed")" = "$wanted" ] || echo 'the end is not written down'
  else
    [ -s "$T_ERR" ] || echo 'no message'
    grep -q '^host-script ' "$calls" || [ "$now" = "$before" ] || echo 'the link changed without a deployment'
  fi
  known_code
}
refused() {
  ! grep -q '^host-script ' "$calls" || echo 'IT DEPLOYS'
  [ "$(readlink "$stack/current" 2>/dev/null)" = "$before" ] || echo 'the link changed'
  [ "$(tree)" = "$tree_before" ] || echo 'SOMETHING IN THE STACK CHANGED'
  [ "$T_RC" = "$FAIL_RC" ] || { [ "$FAIL_CONTROL" = 0 ] && [ "$T_RC" != 0 ]; } || echo "result $T_RC"
  [ "$T_RC" = 0 ] || [ -s "$T_ERR" ] || echo 'no message'
  known_code
}
# Only a warning belongs to them, or a second attempt that ends well: a fetch is repeated once into a new mirror.
harmless='^(git init --quiet --bare|git -C [^ ]*/mirror.git .* fetch )'

# ---- the stories, prepared with the real scripts ----
stack=$base
# An exchange of another release was interrupted, and something lies in tmp: a request that is refused leaves both as they are.
interrupted() { mkdir -p "$1/releases" "$1/tmp"; cp -Rp "$1/releases/$sha" "$1/releases/.$first.old" 2>/dev/null || mkdir "$1/releases/.$first.old"; echo left > "$1/tmp/left-behind"; }
tree() { (cd "$stack" && { find . -type f -exec cksum {} +; find . ! -type f; } | LC_ALL=C sort); }
keep fresh
call "deploy dev $first"                       # refused: not the head any more
call "deploy dev $sha"; assert_rc 0 'control: the first deployment'
third=$(commit_on develop 'third release')
interrupted "$base"; keep running
side=$(work_git checkout -q -b side "$sha" && commit_on side 'never merged')
work_git checkout -q develop
printf '%s\nend\n' "$third" > "$state/acme-dev/left"; keep left
kept=running; again
mkdir -p "$etc/deploy-live"; chmod 755 "$etc/deploy-live"
sed -e 's/^ENV=.*/ENV=prod/' -e 's/acme-dev/acme-live/' "$etc/$account/dev.conf" > "$etc/deploy-live/prod.conf"; chmod 644 "$etc/deploy-live/prod.conf"; keep beside-production
kept=running; again
printf 'aa11 shop-live prod\nbb22 acme-dev staging\n' > "$stubstate/containers"; keep beside-container
kept=running; again
rm "$etc/$account/dev.conf"; write_conf prod; interrupted "$T_DIR/services/acme-prod"; tag site-v1.0.0 "$sha"; tag site-v1.0.1 "$third"; tag site-v1.0.2 "$side"
keep production
rm "$etc/$account/prod.conf"; write_conf stage; tag v1.0.0 "$sha"; merge_to_main "$third"; tag v1.1.0 "$third"
call "deploy stage $third v1.1.0"; assert_rc 0 'control: the highest tag on stage'
interrupted "$T_DIR/services/acme-stage"
keep stage

fail_tools "$T_DIR/stubs" "$plain"
# The scripts begin with a path of their own: here the stand-ins come first in it.
sed "s|^SAFE_PATH=|SAFE_PATH=$T_DIR/stubs:|" "$inst/deploy-root.sh" > "$T_DIR/root.sh"; mv "$T_DIR/root.sh" "$inst/deploy-root.sh"

# ---- requests that are right ----
row() { # $1 name, $2 kept host, $3 stack, $4 request, $5 commit and version that has to run
  kept=$2 stack="$T_DIR/services/$3" asked=$4 wanted=${5:-}
  PATH=$FAIL_PLAIN; again; before=$(readlink "$stack/current" 2>/dev/null); tree_before=$(tree); PATH=$stubs
}
stubs=$PATH FAIL_LEAST=25
row hello running acme-dev hello
greeted() { [ "$T_RC" != 0 ] || { grep -q "^files-sha256 $sum\$" "$T_OUT" && grep -q '^bound env=dev stack=acme-dev$' "$T_OUT"; } || echo 'an answer that is not whole'; [ "$T_RC" = 0 ] || [ -s "$T_ERR" ] || echo 'no message'; }
sum=$(PATH=$FAIL_PLAIN; installed_files_sum)
fail_table hello again request greeted "$harmless"
row first fresh acme-dev "deploy dev $third" "$third develop"
fail_table 'the first deployment of dev' again request deployed "$harmless"
row next running acme-dev "deploy dev $third" "$third develop"
fail_table 'the next deployment of dev' again request deployed "$harmless"

# ---- requests that have to be refused ----
export FAIL_REFUSED=1
FAIL_RC=2
row side running acme-dev "deploy dev $side"
fail_table 'dev, a commit that is not on develop' again request refused "$harmless"
row left left acme-dev "deploy dev $third"
fail_table 'dev, a release that an administrator has left' again request refused "$harmless"
row beside beside-production acme-dev "deploy dev $third"
fail_table 'dev on the host of a production' again request refused "$harmless"
row container beside-container acme-dev "deploy dev $third"
fail_table 'dev beside a production container that was set up by hand' again request refused "$harmless"
row unapproved production acme-prod "deploy prod $sha site-v1.0.0"
fail_table 'production, an older tag' again request refused "$harmless"
row unmerged production acme-prod "deploy prod $side site-v1.0.2"
fail_table 'production, a tag beside main' again request refused "$harmless"
FAIL_RC=0
row older stage acme-stage "deploy stage $sha v1.0.0"
fail_table 'stage, an older tag is skipped' again request refused "$harmless"
unset FAIL_REFUSED
PATH=$FAIL_PLAIN; untag site-v1.0.2; PATH=$stubs
row production production acme-prod "deploy prod $third site-v1.0.1" "$third site-v1.0.1"
fail_table 'the first deployment of production' again request deployed "$harmless"
finish
