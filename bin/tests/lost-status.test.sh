#!/bin/bash
# Where a failure looks like an empty answer or like the end of a file, and a script decides on it (#2095).
# Where the output of a command is used at once its status gets lost: in the head of a loop, for x in $(...), and in a declaration, local x=$(...) or
# export x=$(...). A command that fails is then an empty answer, and the script decides on it. So a deployment, a backup and a restore assign first, look at
# the status, and use the answer after that. And they read a file with cat: a loop "done < file", read < file, mapfile and $(< file) end at a read error as at
# the end of the file and succeed. A glob never fails either: a folder that cannot be read is one without files. The other forms and why they are harmless are in the pull request of #2095.
set -u
. "$(dirname "$0")/lib.sh"
scripts=(bin/docker-list.sh bin/deploy.sh bin/deploy-{host,root,admin,persona,receive}.sh bin/backup.sh bin/backup-copy.sh bin/restore.sh bin/_project.sh
  bin/lib/{backup-copy,fs-probe,stack-work,worker-pause,env-value,compose-defaults,media-lock,mail-lock}.sh bin/lib/deploy-{root-config,log,remote,target,alphabets}.sh)
lost() { # $@ files: the lines with one of these forms; a comment is none
  local found rc=0
  found=$(grep -nHE -e '(^ *|[;{&|(] *|(then|do|else) )for [A-Za-z_]+ in [^;]*\$\([^(]' \
    -e '(^ *|[;{&|(] *|(then|do|else) )(local|export|readonly|declare)( [^;]*)? [A-Za-z_]+="?(\$\{[^}]*-)?\$\([^(]' \
    -e '(^ *|[;{&|] *)done *<[^<]' -e '(^ *|[;{&|(] *|(then|do|else) )(IFS=[^ ]* )?read [^;|<]*<[^<]' -e '\$\(<' -e '(^ *|[;{&|(] *|(then|do|else) )(mapfile|readarray) ' \
    -e '(^ *|[;{&|(] *|(then|do|else) )for [A-Za-z_]+ in [^;]*/\*' "$@") || rc=$?
  [ "$rc" -le 1 ] || { echo 'cannot search'; return; }
  printf '%s\n' "$found" | sed -E '/^[^:]*:[0-9]+: *#/d; /^$/d'
}
assert_eq '' "$(cd "$T_ROOT" && lost "${scripts[@]}")" 'no loop and no declaration takes the output of a command without its status, no file is read without the status of the reading, and no folder is listed with a glob'
cat > "$T_DIR/sample" <<'TEXT'
for name in $(sort list); do :; done
if true; then for name in a $(sort list); do :; done; fi
local value=$(sort list)
export A=1 VALUE="$(sort list)"
local value=${1:-$(sort list)}
# for name in $(sort list) in a comment
local value; value=$(sort list) || return 1
for name in a b; do value=$(sort "$name") || exit 1; done
local sum=$((1 + 2))
echo "no room for it in $(pwd)"
while IFS= read -r line; do :; done < list
IFS= read -r line < list || exit 1
lines=$(< list)
mapfile -t lines < list
while read -r line; do :; done < <(sort list)
while read -r line; do :; done <<< "$lines"
if IFS=, read -r one two <<< "$lines"; then echo "it is done <now>"; fi
for file in "$folder"/*; do :; done
for file in "${files[@]}" two; do case "$file" in */*) ;; esac; done
TEXT
assert_eq '1 2 3 4 5 11 12 13 14 15 18' "$(lost "$T_DIR/sample" | cut -d: -f2 | paste -sd' ' -)" 'control: these forms are found, and nothing else'

# The settings of a stack: a file that cannot be read is not one without the key, or a default would decide in its place.
printf 'A=1\n' > "$T_DIR/env"
. "$T_ROOT/bin/_project.sh"; . "$T_ROOT/bin/lib/compose-defaults.sh"; . "$T_ROOT/bin/lib/stack-work.sh"
env_value "$T_DIR/env" A > /dev/null; assert_eq 0 $? 'a key that is there'
env_value "$T_DIR/env" B > /dev/null; assert_eq 1 $? 'a key that is not there'
env_value "$T_DIR/gone" A > /dev/null 2>&1; assert_eq 2 $? 'a file that cannot be read'
# A disk that fails in the middle: what was read until then is no answer, whether the key was in it or not.
printf 'A=1\n%s\nSTACK=one\nA=2\n' '# filler' > "$T_DIR/env"
half() { (cat() { command head -c 8 "$1"; return 1; }; "$@"); }
for key in A STACK; do half env_value "$T_DIR/env" "$key" > /dev/null; assert_eq 2 $? "only half of the file can be read: $key"; done
env_value "$T_DIR" A > /dev/null 2>&1; assert_eq 2 $? 'a directory in the place of the file'
: > "$T_DIR/empty"; env_value "$T_DIR/empty" A > /dev/null; assert_eq 1 $? 'an empty file has no key'
# The shell hands the text to its loop in a temporary file, a newer one only a long text. No file can be written here, as on a full disk.
{ echo 'A=1'; head -c 200000 /dev/zero | tr '\0' '#'; echo; } > "$T_DIR/long"
no_room() { (trap '' XFSZ; ulimit -f 0; "$@" 2> /dev/null); }
env_value "$T_DIR/long" A > /dev/null; assert_eq 0 $? 'control: a long file is read'
no_room env_value "$T_DIR/long" A > /dev/null; assert_eq 2 $? 'without room for the temporary file nobody knows whether the key is there'
no_room env_value "$T_DIR/long" B > /dev/null; assert_eq 2 $? 'nor whether it is not'
if [ -r /proc/$$/mem ]; then env_value /proc/$$/mem A > /dev/null 2>&1; assert_eq 2 $? 'the same with a real read error'; fi
fails() { # $1 description, $2… command: it fails and prints no answer
  local answer rc=0; answer=$("${@:2}" 2> /dev/null) || rc=$?
  [ "$rc" != 0 ] && [ -z "$answer" ] && pass "$1" || fail "$1" "status $rc, answer '$answer'"
}
unset ROBOTS_NOINDEX HSTS_POLICY BACKUP_KEEP BACKUP_KEEP_DAYS
ENV_FILE="$T_DIR/env"
assert_eq '5|1|subdomains' "$(env_get B 5)|$(derive_robots_noindex staging)|$(derive_hsts_policy prod https://www.example.test)" 'control: without the key the default counts'
ENV_FILE="$T_DIR/gone"
fails 'no default for a setting that nobody could read' env_get BACKUP_KEEP 5
fails 'nor for what search engines may do' derive_robots_noindex prod
fails 'nor for what browsers keep for a year' derive_hsts_policy prod https://www.example.test
mkdir "$T_DIR/broken"; printf '#!/bin/bash\nhead -c 8 "$1"; exit 1\n' > "$T_DIR/broken/cat"; chmod +x "$T_DIR/broken/cat"
fails 'nor for the project and the files that Compose works on' env PATH="$T_DIR/broken:$PATH" "$T_ROOT/bin/docker-list.sh" --env-file "$T_DIR/env" --compose-args
mkdir "$T_DIR/stack"
fails 'nor for how many archives stay' backup_settings "$T_DIR/stack"
# The same where two answers are compared: two empty ones are equal.
. "$T_ROOT/bin/lib/deploy-root-config.sh"
cfg_base="$T_DIR/stack"; mkdir -p "$cfg_base/releases/one/backend/migrations"; echo x > "$cfg_base/releases/one/backend/migrations/Version1.php"
git_mirror() { [ "$1" = ls-tree ] || echo 0123; } # the commit has no migration
paste() { return 1; }
fails 'nor are the migrations of a release whole when nobody could compare them' migrations_whole one
printf 'STACK=one\nBASE=/srv/one\n' > "$T_DIR/conf"
configured() (fail() { echo "$1" >&2; exit 1; }; cfg_seen=' '; "$@" config_read "$T_DIR/conf" && echo "$cfg_stack")
assert_eq one "$(configured)" 'control: a configuration is read'
fails 'and half of it does not count' configured half
finish
