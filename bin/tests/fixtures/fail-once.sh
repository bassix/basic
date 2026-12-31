# shellcheck shell=bash
# "A failure is never nothing there" (#2284, #2095), observed: a script runs again and again, and each time exactly one call fails, prints nothing and
# changes nothing. A call is one of a tool or, with fail_php, of a file function of PHP. Then the script has to end with an error, or say that
# something is missing. Sourced after lib.sh; the stand-ins of the suite come first.

# fail_tools <directory of the stand-ins, first in PATH> <PATH without them> [stand-in that calls the tools of the script itself]: a wrapper in front of
# every tool notes the call, and the wanted one fails. What the other stand-ins do themselves is no call of the script.
fail_tools() {
  local dir=$1 plain=$2 passes=${3:-} tool real path
  FAIL="$T_DIR/fail"; FAIL_PLAIN=$plain; export FAIL FAIL_PLAIN
  mkdir -p "$FAIL"; : > "$FAIL/calls"
  # Times and random parts go, so that a call has the same line in every run. The settings are files, because some scripts empty their environment.
  cat > "$FAIL/step" <<EOF
line="\$tool \$*"; test="$T_DIR" # as a variable: the Bash of a Mac does not find a quoted path with slashes
if [ "\$tool \${1:-}" = 'docker compose' ]; then # without the project and its files, which every call names
  line='docker compose'; words=(); for word in "\${@:2}"; do words+=("\$word"); done
  while case "\${words[0]:-}" in -p|--env-file|-f) true ;; *) false ;; esac; do words=("\${words[@]:2}"); done
  line="\$line \${words[*]:-}"
fi
line=\${line//"\$test"/}; line=\${line:0:500}; line=\${line//\$'\n'/ }
# Before the times: on a Mac a random name below .../T/ can look like one.
while [[ "\$line" =~ \.unfinished-copy-[0-9a-f]{32}|\.unfinished-[A-Za-z0-9]{6}|\.copy-[A-Za-z0-9]{6}|/tmp\.[A-Za-z0-9]{8,} ]]; do line=\${line//"\${BASH_REMATCH[0]}"/<random>}; done
line=\${line//????????T??????Z/T}
[[ ! "\$line" =~ /share\.pl\ [0-9]+\ [0-9]+\  ]] || line=\${line//"\${BASH_REMATCH[0]}"//share.pl } # the seconds that are left
while [[ "\$line" =~ [0-9a-f]{64} ]]; do line=\${line//"\${BASH_REMATCH[0]}"/<sum>}; done # of an encrypted file, so another one in every run
while [[ "\$line" =~ -[0-9a-f]{16}[.]sealed ]]; do line=\${line//"\${BASH_REMATCH[0]}"/-<digits>.sealed}; done # the same in its name
case "\$line" in *.wake.*) line=\${line%%.wake.*}.wake ;; date\ *) line=\${line//[0-9]/N} ;; head\ -c\ [0-9][0-9][0-9][0-9][0-9][0-9]*) line='head -c room' ;; *????-??-??T??:??:??Z*) line=\${line//????-??-??T??:??:??Z/T} ;; esac
for random in .backup .work.objects .part.objects .lock.objects .work .part .lock run .adopt deploy-hello .env.setup; do
  case "\$line" in *"\$random".??????*) line=\${line//"\$random".??????/\$random} ;; esac
done
line=\${line//restore-check-????????????????@/restore-check@}
EOF
  # "perl -e" is the time limit of a test, not a call of a script.
  cat "$FAIL/step" - > "$FAIL/tool" <<EOF
[[ "\$line" = 'perl -e'* ]] || printf '%s\n' "\$line" >> "$FAIL/calls"
if [ -s "$FAIL/line" ] && [ "\$line" = "\$(< "$FAIL/line")" ]; then
  echo x >> "$FAIL/met"; met=0; while read -r _; do met=\$((met + 1)); done < "$FAIL/met"
  [ "\$met" != "\$(< "$FAIL/time")" ] || { echo 'synthetic failure' >&2; exit 2; }
fi
EOF
  for tool in apk awk basename cat chmod chown cmp comm cp curl cut date dd df dirname docker du find flock git grep gzip head id jq ln ls mariadb mariadb-dump mkdir mktemp mv node od perl php ps readlink rm rmdir \
    sed sha256sum shasum sort ssh stat sync tail tar tee touch tr wc; do
    real=$(PATH=$plain command -v "$tool") || real=''; path=''
    if [ -f "$dir/$tool" ]; then
      PATH=$plain mv "$dir/$tool" "$dir/$tool.real"; real="$dir/$tool.real"
      [ "$tool" = "$passes" ] || path="PATH=$(printf '%q' "$plain")"
    fi
    [ -n "$real" ] || continue
    printf '#!/bin/bash\ntool=%s; . %q\n%s exec %q "$@"\n' "$tool" "$FAIL/tool" "$path" "$real" > "$dir/$tool"
    PATH=$plain chmod +x "$dir/$tool"
  done
}

# fail_php <directory of the stand-ins>: after fail_tools. The code that a script gives to "php -r" runs as it is; only, each of these functions is
# noted and can give the answer of a failure.
fail_php() {
  export FAILING='scandir|fileperms|filetype|filesize|chdir|getcwd|mkdir|rename|chmod|rmdir|fopen|fflush|rewind|fsync|stream_copy_to_stream|hash_update_stream|readfile|file_put_contents'
  PATH=$FAIL_PLAIN cat > "$FAIL/functions.php" <<'EOF'
function failing(string $function): bool {
    $line = "php: $function";
    $of = getenv('FAIL');
    file_put_contents("$of/calls", "$line\n", FILE_APPEND);
    if ($line !== @file_get_contents("$of/line")) { return false; }
    file_put_contents("$of/met", "x\n", FILE_APPEND);
    return (int) file_get_contents("$of/time") === count(file("$of/met"));
}
foreach (explode('|', getenv('FAILING')) as $function) {
    eval("function failing_$function(...\$a) { return failing('$function') ? false : $function(...\$a); }");
}
EOF
  PATH=$FAIL_PLAIN cat > "$1/php" <<'EOF'
#!/bin/bash
tool=php; . "$FAIL/tool"
real="${BASH_SOURCE[0]}.real"
[ "$1" = -r ] || exec "$real" "$@"
code=$(printf '%s' "$2" | PATH=$FAIL_PLAIN perl -pe 's/(?<![\w\$>:])($ENV{FAILING})\(/failing_$1(/g'); shift 2
exec "$real" -r "$(PATH=$FAIL_PLAIN cat "$FAIL/functions.php")$code" "$@"
EOF
}

fail_said() { sed -E 's/[0-9]+/N/g' "$T_OUT" "$T_ERR"; } # what a person reads, also the words of the tool itself if the script lets them through

# fail_table <name> <function that puts everything back> <function that runs the script with run> <function that prints what is wrong with the result>
# [pattern of calls that may fail without a word]: every different call; one that is made more often fails the first time and the last time.
# FAIL_TIMED is a pattern of calls that a loop beside the script makes once a second: how many there are depends on the time, so only the first one fails.
# FAIL_ONLY is a pattern of the only calls that fail, for a second start of a script that differs in a few calls from a table that runs already.
# The function that puts everything back has to put back everything that decides which calls are made: also a file that the script creates only once.
# FAIL_LEAST: so many cases at least. The look at a directory above the test does not count: how many there are depends on where the test lies.
# FAIL_SKIP names a file with calls that another table has already.
# FAIL_CONTROL is 1 while nothing fails. FAIL_REFUSED=1: the script has to refuse this call, so one that is refused in the same words is right.
fail_table() {
  local name=$1 reset=$2 start=$3 judge=$4 harmless=${5:-} line count time gaps='' cases=0 above=0 row wrong stubs=$PATH control
  rm -f "$FAIL/line" "$FAIL/met"
  PATH=$FAIL_PLAIN; "$reset"; : > "$FAIL/calls"; PATH=$stubs; "$start"; PATH=$FAIL_PLAIN
  control=$T_RC; fail_said > "$FAIL/control"
  FAIL_CONTROL=1; wrong=$("$judge"); FAIL_CONTROL=0; assert_eq '' "$wrong" "$name: control, nothing fails (result $T_RC)"
  sort "$FAIL/calls" | uniq -c | sed -E 's/^ *([0-9]+) /\1 /' > "$FAIL/all"
  while IFS= read -r line; do
    count=${line%% *}; line=${line#* }
    [ -z "$harmless" ] || ! [[ "$line" =~ $harmless ]] || continue
    [ -z "${FAIL_ONLY:-}" ] || [[ "$line" =~ $FAIL_ONLY ]] || continue
    [ -z "${FAIL_SKIP:-}" ] || ! grep -qxF -- "$line" "$FAIL_SKIP" || continue
    [ -z "${FAIL_TIMED:-}" ] || ! [[ "$line" =~ $FAIL_TIMED ]] || count=1
    for time in 1 "$count"; do
      "$reset"; rm -f "$FAIL/met"; cases=$((cases + 1))
      case "$line" in 'ls -ldn '*) case "$T_DIR/" in "${line#ls -ldn }"/*) above=$((above + 1)) ;; esac ;; esac
      printf '%s' "$line" > "$FAIL/line"; echo "$time" > "$FAIL/time"
      PATH=$stubs; "$start"; PATH=$FAIL_PLAIN
      rm -f "$FAIL/line"
      row=$'\n'"       [${line:0:170}, $time of $count: "
      [ "$(wc -l 2>/dev/null < "$FAIL/met" || echo 0)" -ge "$time" ] || gaps="$gaps${row}it did not happen]"
      [ "$T_RC" != 142 ] || gaps="$gaps${row}it hangs]"
      [ -n "${FAIL_REFUSED:-}" ] || [ "$T_RC" != "$control" ] || ! fail_said | cmp -s - "$FAIL/control" || gaps="$gaps${row}nobody hears of it]"
      wrong=$("$judge"); [ -z "$wrong" ] || gaps="$gaps${row}$wrong]"
      [ "$count" != 1 ] || break
    done
  done < "$FAIL/all"
  PATH=$stubs
  [ -z "$gaps" ] && [ $((cases - above)) -ge "${FAIL_LEAST:-40}" ] && pass "$name: $cases times one call fails, and it is never taken for \"nothing there\"" || fail "$name: $cases cases, $above of them for directories above the test" "$gaps"
}
