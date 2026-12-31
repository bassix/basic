# shellcheck shell=bash
# The stand of deploy-admin-fail and deploy-admin-fail-adopt (#2095, #2793): a stack on which bin/deploy-admin.sh and bin/deploy-persona.sh, started as
# root, meet the failure of every call of a tool (fail-once.sh), with the stories prepared by the real scripts. Sourced after lib.sh.
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/deploy-root-host.sh"
: "${T_DIR:?}" "${state:?}" "${stubstate:?}"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
keep() { mkdir -p "$T_DIR/kept/$1"; cp -Rp "$T_DIR/services" "$state" "$etc" "$stubstate" "$T_DIR/kept/$1/"; }
again() {
  rm -rf "${T_DIR:?}/services" "${state:?}" "${etc:?}" "${stubstate:?}"
  cp -Rp "$T_DIR/kept/$kept/." "$T_DIR/"
  : > "$calls.env"
}
ran() { grep -q '^host-script ' "$calls"; }
runs() { basename "$(readlink "$base/current" 2>/dev/null)"; }

# ---- the stories, prepared with the real scripts ----
sed 's#^PATH=.*#&:/usr/sbin:/sbin#' "$etc/$account/dev.conf" > "$T_DIR/c"; cat "$T_DIR/c" > "$etc/$account/dev.conf"
mkdir -p "$stubstate/data/backups"; archive=acme-dev-backup-20270115T031500Z-mariadb.tar.gz
echo archive > "$stubstate/data/backups/$archive"
printf 'acme-dev_worker running\nacme-dev_media-worker exited\n' > "$stubstate/workers"
printf 'APP_NAME=acme-dev\nDB=mariadb\nAPP_SECRET=synthetic-host-secret\n' > "$base/.env"
mkdir -p "$work/mcr/tools" "$work/mcr/server"
cp "$T_ROOT/mcr/tools/ensure-role-accounts.mjs" "$work/mcr/tools/"; cp "$T_ROOT"/mcr/server/*.mjs "$work/mcr/server/"
second=$(commit_on develop 'with the persona tool')
call "deploy dev $second"; assert_rc 0 'control: the first release runs'
third=$(commit_on develop 'third release')
call "deploy dev $third"; assert_rc 0 'control: the next one runs'
planted="$base/releases/$first"; mkdir -p "$planted/bin"; cp "$base/releases/$second/bin/deploy-host.sh" "$planted/bin/"; echo develop > "$planted/.deploy-version"
mkdir -p "$etc/operators"; echo acme-dev > "$etc/operators/anna"
keep running
newer=$(commit_on develop 'left by an administrator'); work_git reset -q --hard "$third"; work_git push -q -f "$server" "$third:refs/heads/develop"
printf '%s\nend\n' "$newer" > "$state/acme-dev/left"
printf 'release %s\nbackup /var/www/html/backend/var/data/backups/%s\nmigration Version20270115120000\nend\n' "$third" "$archive" > "$base/.deploy-maintenance"
keep closed

fail_tools "$T_DIR/stubs" "$plain"
stubs=$PATH FAIL_LEAST=25
for name in deploy-admin deploy-persona; do
  PATH=$plain; sed "s|^SAFE_PATH=|SAFE_PATH=$T_DIR/stubs:|" "$inst/$name.sh" > "$T_DIR/c"; mv "$T_DIR/c" "$inst/$name.sh"; PATH=$stubs
done


# ---- the judge of "again" and "back"; $wanted: the release that has to run ----
finished() { # $wanted: the release that has to run
  if [ "$T_RC" = 0 ]; then
    ran && [ "$(runs)" = "$wanted" ] && [ "$(cat "$state/acme-dev/deployed")" = "$wanted develop" ] || echo 'success, but the release does not run or is not written down'
    [ ! -e "$base/.deploy-maintenance" ] || echo 'success, and the site stays closed'
  else
    [ -s "$T_ERR" ] || grep -q '^Stopped, nothing was changed' "$T_OUT" || echo 'no message'
    ran || [ "$(runs)" = "$third" ] || echo 'the link changed without a deployment'
  fi
  [ "$(runs)" != "$second" ] || grep -Fxq "$third" "$state/acme-dev/left" || echo 'THE KEY CAN BRING BACK the release that was left'
  [ "$kept" != closed ] || [ ! -s "$calls.env" ] || grep -q '^DEPLOY_BACKUP_RESTORED=1$' "$calls.env" || echo 'THE OLDER RELEASE STARTS as if nothing had happened to the database'
  [ ! -s "$calls.env" ] || ! grep -q '^DEPLOY_BACK_WITHOUT_BACKUP=1$' "$calls.env" || echo 'no backup was made'
}
# Git that does not say whether a release contains the left one: then the note stays and goes on refusing, which is the safe side.
ancestry='^git -C [^ ]*/mirror.git merge-base '
