#!/bin/bash
# Projects without our nginx image render docker/nginx/default.conf themselves and replace fixed lines (#2599). When one
# of those lines changes or a new one appears, their rendering breaks: this test asks for an upgrade note first.
set -u
. "$(dirname "$0")/lib.sh"
nginx="$T_ROOT/docker/nginx"

lines() {
	local file name line
	for file in "$1"/default.conf "$1"/*.inc; do
		case "$file" in *-dev.inc | */public-static.inc) continue ;; esac
		# An included file that lies beside the template needs no replacement, wherever it is included.
		sed -nE 's/^[[:space:]]*((include|listen|root|resolver|log_format|proxy_pass|set \$php_upstream|access_log \/dev)[[:space:]\/].*;)[[:space:]]*(#.*)?$/\1/p' "$file" |
			while IFS= read -r line; do
				name=${line##*/}
				case "$line" in include\ /etc/nginx/conf.d/*) [ ! -f "$1/${name%;}" ] || continue ;; esac
				printf '%s\n' "$line"
			done
	done | LC_ALL=C sort -u
}
listed() { grep -v '^#' "$T_ROOT/docker/nginx-adapter-lines.txt"; }

if [ "$(listed)" = "$(lines "$nginx")" ]; then
	pass 'the list names the lines another renderer relies on'
else
	diff <(listed) <(lines "$nginx") >&2
	fail 'lines of docker/nginx changed: write upgrading.d/<issue>.upgrade.md with the old and the new line, then update docker/nginx-adapter-lines.txt'
fi

# The change of #2063 would have been found: a new included file, a new listener and another log format.
cp -R "$nginx" "$T_DIR/nginx"
perl -pi -e 's/^server \{/server {\n    include \/tmp\/new.inc;\n    listen 8099;/; s/log_format safe .-/log_format safe \x27+/' "$T_DIR/nginx/default.conf"
changed=$(diff <(listed) <(lines "$T_DIR/nginx") | grep '^[<>]')
printf '%s\n' "$changed" >"$T_DIR/changed"
assert_contains "$T_DIR/changed" '> include /tmp/new.inc;' 'a new written file is found'
assert_contains "$T_DIR/changed" '> listen 8099;' 'a new listener is found'
assert_contains "$T_DIR/changed" "< log_format safe '- " 'a changed log format is found'
finish
