# shellcheck shell=bash
# share_stat <directory of the stand-ins> <pattern of paths>: a stand-in for stat (#2626). Every directory that matches lies on a file system of another
# machine, as a mounted share does; in the tests all of them lie on the same one. STUB_DISK names the part of the original beside which the target lies when no
# share is mounted: stack, system, docker, media or mail. Then the stack, the system and the folder with this name have a file system of their own. With
# "above" the share is mounted at a directory above the target.
share_stat() {
  local real
  real=$(command -v stat)
  cat > "$1/stat" <<SH
#!/bin/bash
case "\$1 \$2 \$3" in '-L -c %d'|'-L -f %d')
  case "\${STUB_DISK:-share}:\$4" in
    share:$2/.|above:$2/.|above:$2/..) echo 4711; exit 0 ;;
    system:$2/.) exec "$real" -L "\$2" "\$3" / ;; system:/) ;; system:*) echo 4712; exit 0 ;;
    docker:$2/.|docker:*/docker-root|media:$2/.|media:*/media|mail:$2/.|mail:*/mail) echo 4713; exit 0 ;;
  esac ;;
esac
exec "$real" "\$@"
SH
  chmod +x "$1/stat"
}
# late_change <directory> <file for the notes>: a stand-in for perl. Somebody on the other machine changes the first byte before the full read
# (LATE=before), or the last byte after the rename (LATE=after); with LATE=kill the script dies there, as in a power failure.
# LATE=unread: it cannot be read back in time; broken: with a read error, once; slow: it takes three seconds. LATE=stuck: it does not get its name. Each time is
# noted.
late_change() {
  local real
  real=$(command -v perl)
  mkdir -p "$1" && cat > "$1/perl" <<SH
#!/bin/bash
changed() {
  "$real" -e 'open my \$f, "+<", \$ARGV[0] or die; seek \$f, -1, 2 if \$ARGV[1] eq "after"; read(\$f,my \$b,1)==1 or die; seek \$f,-1,1 or die; print \$f chr(ord(\$b)^1)' "\$1" "\$LATE" && echo "\$LATE" >> "$2"
}
case "\$LATE: \$* " in
  before:*'/share.pl '*' read '*'.unfinished-copy-'*) changed "\$5/\$6" ;;
  slow:*'/share.pl '*' read '*'.unfinished-copy-'*' all '*) echo slow >> "$2"; sleep 3 ;;
  unread:*'/share.pl '*' read '*'.sealed tail '*) echo unread >> "$2"; exit 142 ;;
  broken:*'/share.pl '*' read '*'.sealed all '*) [ -e "$2" ] || { echo broken > "$2"; exit 6; } ;;
esac
case " \$* " in *'/share.pl '*' run '*' move_to '*.unfinished-copy-*'.sealed ') ;; *) exec "$real" "\$@" ;; esac
[ "\$LATE" != stuck ] || { echo stuck >> "$2"; exit 1; }
"$real" "\$@"; rc=\$?
[ "\$LATE" != after ] || changed "\${!#}"
[ "\$LATE" != kill ] || { echo kill >> "$2"; kill -9 "\$PPID"; }
exit "\$rc"
SH
  chmod +x "$1/perl"
}
