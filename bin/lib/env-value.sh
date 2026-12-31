# shellcheck shell=bash
# The one parser of an environment file: read as data, never sourced or evaluated. Used by every project script (bin/_project.sh) and, installed on a
# deployment host, by bin/lib/deploy-root-config.sh. With two parsers the host would check another value than the deployment uses (#2095).
# env_value <file> <key>: the last assignment wins; leading blanks, "export", quotes and a comment behind the value are understood. 1: the key is
# not there, 2: the file cannot be read. That is not the same: a default in the place of a value that nobody could read decides something.
# A file on which a decision rests is read with cat and its status, here and in every script of a deployment, a backup and a restore. A loop
# "while read", mapfile and $(< file) end at a read error as at the end of the file, and so do sed, sort, cut and comm of the PHP image (#2095).
env_value() {
  local text key="$2" line value="" found=1
  text=$(cat "$1") || return 2
  while IFS= read -r line; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    case "$line" in "export "*) line="${line#export }"; line="${line#"${line%%[![:space:]]*}"}" ;; esac
    case "$line" in "$key="*) value="${line#"$key="}"; found=0 ;; esac
  done <<< "$text" || return 2 # the shell could not make its temporary file. The loop itself always ends with 0: its last command is the case
  [ "$found" -eq 0 ] || return 1
  case "$value" in
    \"*\") value="${value#\"}"; value="${value%\"}" ;;
    \'*\') value="${value#\'}"; value="${value%\'}" ;;
    *) value="${value%% #*}"; value="${value%"${value##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$value"
}
