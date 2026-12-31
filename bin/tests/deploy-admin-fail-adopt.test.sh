#!/bin/bash
# bin/deploy-admin.sh ... adopt, the move of a stack that people start as root (#2095): every call of a tool fails once, on one file system and between
# two. A move keeps every file and can be repeated. The other commands, and bin/deploy-persona.sh, are in deploy-admin-fail and
# deploy-admin-fail-back.
# The releases come from bin/deploy-root.sh and bin/deploy-host.sh; the stand also copies mcr/tools/ensure-role-accounts.mjs and mcr/server.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/deploy-admin-fail.sh"

# ---- adopt, on one file system and between two ----
PATH=$plain; kept=running; again; older_stack "$third"; PATH=$stubs
files() { (cd "$1" 2>/dev/null && find . -type f -exec shasum {} + | LC_ALL=C sort); }
fresh() { rm -rf "$state/acmeshop-dev"; layout; }
adopt() { move 'acmeshop-dev\n'; }
PATH=$plain; fresh; expected=$(files "$old/docker-data"); PATH=$stubs
moved() {
  local place wrong=''
  if [ "$T_RC" = 0 ]; then
    [ "$(files "$new/docker-data")" = "$expected" ] || echo 'media or mail are not complete'
    [ ! -e "$old" ] || echo 'the former directory is still there'
    [ "$(readlink "$new/current")" = "$new/releases/$third" ] || echo 'current does not name the new place'
    [ "$(cut -d' ' -f1 "$stubstate/volumes")" = acmeshop-dev_mariadb_data ] || echo 'the names of the volumes are not right'
    return
  fi
  for place in "$old" "$new"; do [ "$(files "$place/docker-data")" != "$expected" ] || wrong=whole; done
  [ "$wrong" = whole ] || echo 'NO PLACE HOLDS EVERY FILE'
  [ -s "$T_ERR" ] || echo 'no message'
  ! grep -q '^docker compose' "$stubstate/docker-calls" || grep -q 'site is stopped' "$T_ERR" || echo 'the site is down, and nobody says so'
  adopt; [ "$T_RC" = 0 ] || { echo "typed again it ends with: $(tail -n 1 "$T_ERR")"; return; }
  [ "$(files "$new/docker-data")" = "$expected" ] && [ ! -e "$old" ] || echo 'typed again it does not finish'
}
fail_table 'adopt' fresh adopt moved
PATH=$plain; mv "$T_DIR/stubs/ln.real" "$T_DIR/stubs/ln.first" 2>/dev/null || true
real_ln=$(command -v ln)
cat > "$T_DIR/stubs/ln.other" <<SH
#!/bin/bash
case "\$*" in *.probe) echo 'Invalid cross-device link' >&2; exit 1 ;; esac
exec "$real_ln" "\$@"
SH
chmod +x "$T_DIR/stubs/ln.other"; sed "s|exec $real_ln |exec $T_DIR/stubs/ln.other |" "$T_DIR/stubs/ln" > "$T_DIR/c"; cat "$T_DIR/c" > "$T_DIR/stubs/ln"; PATH=$stubs
fail_table 'adopt between two file systems' fresh adopt moved '^ln [^ ]*/.adopt '
finish
