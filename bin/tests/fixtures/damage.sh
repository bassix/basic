# shellcheck shell=bash
# A note that is damaged (#2095): by hand, by a full disk, in a copy that was put back. For deploy-notes, deploy-notes-root and backup. Sourced after lib.sh.
#   empty       nothing is in it
#   cut         the second half of its bytes is missing
#   short       the last line is missing; of a single line the line break
#   doubled     everything stands in it twice, so there are two lines instead of one
#   unreadable  a directory lies in its place: root cannot read that either
DAMAGES='empty cut short doubled unreadable'
damage() { # $1 file, $2 kind
  local text; text="$T_DIR/before-the-damage"
  [ -L "$1" ] || [ -f "$1" ] || { fail "there is nothing to damage at $1"; return; }
  if [ -L "$1" ]; then damage_link "$1" "$2"; return; fi
  cp "$1" "$text"
  case "$2" in
    empty) : > "$1" ;;
    cut) head -c $(($(wc -c < "$text") / 2)) "$text" > "$1" ;;
    short) if [ "$(wc -l < "$text")" -gt 1 ]; then sed '$d' "$text" > "$1"; else printf '%s' "$(cat "$text")" > "$1"; fi ;;
    doubled) cat "$text" "$text" > "$1" ;;
    unreadable) rm "$1"; mkdir "$1" ;;
  esac
}
damage_link() { # the same for "current", whose text is its target
  local target; target=$(readlink "$1"); rm "$1"
  case "$2" in
    empty) ln -s "${target%/*}/" "$1" ;; # the name of the release is missing
    cut) ln -s "${target%????????????????????}" "$1" ;;
    short) ln -s "${target%?}" "$1" ;;
    doubled) ln -s "$target"$'\n'"$target" "$1" ;;
    unreadable) mkdir "$1" ;;
  esac
}
