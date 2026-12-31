# shellcheck shell=bash
# Path guard for the stores a script may empty (#2067). Sourced by bin/demo-fresh.sh. Bash 3.2 and stock macOS tools only
# (no realpath, no readlink -f). Nothing here enters a directory: a store that the container user owns (mode 700) can still
# be judged by its path alone.

# canon <absolute path>: canonical path without entering any directory. `.`, `..` and `//` are resolved lexically, symlinks
# with readlink one component at a time; components that do not exist stay as written. Exit 1 (no output) when the path is
# empty, relative, or a symlink chain does not end.
canon() {
	local rest=$1 out='' comp target n=0
	case "$rest" in /*) ;; *) return 1 ;; esac
	rest=${rest#/}
	while [ -n "$rest" ]; do
		comp=${rest%%/*}
		if [ "$comp" = "$rest" ]; then rest=''; else rest=${rest#*/}; fi
		case "$comp" in '' | .) continue ;; ..) out=${out%/*}; continue ;; esac
		out="$out/$comp"
		if [ -L "$out" ]; then
			n=$((n + 1))
			[ "$n" -le 40 ] || return 1
			target=$(readlink "$out") || return 1
			case "$target" in
			/*) out=''; rest="${target#/}${rest:+/$rest}" ;;
			*) out=${out%/*}; rest="$target${rest:+/$rest}" ;;
			esac
		fi
	done
	printf '%s' "${out:-/}"
}

# inside <path> <folder>: the path is the folder itself or lies below it. Exit 2 when either cannot be resolved.
inside() {
	local a b
	a=$(canon "$1") || return 2
	b=$(canon "$2") || return 2
	case "$a/" in "$b"/*) return 0 ;; esac
	return 1
}

# store_refuse <path> <home> <root>: prints why a store may never be emptied and returns 1; returns 0 when the path is
# acceptable. Refused: an unresolvable path (empty, relative, symlink loop), a path that is, contains or lies above the home
# folder, the repository root or `/`, and a top-level folder (fewer than three components).
store_refuse() {
	local path=$1 home=${2:-} root=${3:-} real kept
	real=$(canon "$path") || { printf "'%s' cannot be resolved (it is empty, not an absolute path, or a symlink chain that does not end)" "$path"; return 1; }
	if [ "$(printf '%s' "$real" | awk -F/ '{print NF-1}')" -lt 3 ] || [ "$real" = / ]; then
		printf "'%s' resolves to '%s', a top-level folder" "$path" "$real"; return 1
	fi
	for kept in "$home" "$root"; do
		[ -n "$kept" ] || continue
		if inside "$kept" "$real"; then printf "'%s' resolves to '%s', which is or contains '%s'" "$path" "$real" "$kept"; return 1; fi
	done
	return 0
}
