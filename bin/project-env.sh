#!/bin/bash
# Derives the local environment of a build-out (customer project) from its name, so that a second stack beside the
# starter's own runs without a collision (#1030, R-41-10). Non-secret values only; secrets stay with `make setup`.
# Usage: bin/project-env.sh <name> [--remote <url>] [--number NN] [--env-file <path>] [--dry-run]
#   <name>        project name (lower-case letters, digits, hyphens): APP_NAME, IMAGE_REPOSITORY and the Compose prefix
#   --remote      the customer repository; GITEA_OWNER, GITEA_REPO and GITEA_USER follow it (ssh, scp-like or https URL)
#   --number NN   project number 03-99: port block 1NN00-1NN99; default: the lowest block nothing listens on or publishes
#   --env-file    default <checkout>/.env, created from .env.dist when missing (mode 600). The new .env of a checkout is for a local
#                 environment and gets DOCKER_MODE=dev unless DOCKER_MODE names another (#1997); a file named here keeps prod of the template
#   --dry-run     print what would change, write nothing
# Only values still at the starter default are replaced (a value you set stays), so the script is safe to run again:
#   APP_NAME, IMAGE_REPOSITORY, GITEA_OWNER/GITEA_REPO/GITEA_USER, every 102NN port (and the URLs holding one) and the
#   EDGE_SUBNET/EDGE_CADDY_ADDR/EDGE_NGINX_ADDR block 172.30.250.x (a free /29 on 172.30.252-254 or 172.30.249 downwards that no
#   Docker network overlaps; 250 and 251 belong to the starter's dev and stage). Backups are named <APP_NAME>-backup-*.
# The name `basic` is the starter itself and changes nothing. Without Docker nothing can be checked: block 03 and subnet 252
# are taken, flagged as unverified; pass --number to choose.
set -u
. "$(dirname "$0")/lib/common.sh"
usage='Usage: bin/project-env.sh <name> [--remote <url>] [--number NN] [--env-file <path>] [--dry-run]'

name=${1:-}
[ $# -ge 1 ] || die "$usage"
shift
remote='' number=${PROJECT_NUMBER:-} env_file='' dry=0
while [ $# -gt 0 ]; do
	case "$1" in
		--dry-run) dry=1; shift ;;
		--remote | --number | --env-file)
			[ $# -ge 2 ] || die "$usage"
			case "$1" in --remote) remote=$2 ;; --number) number=$2 ;; --env-file) env_file=$2 ;; esac
			shift 2 ;;
		*) die "$usage" ;;
	esac
done
case "$name" in '' | -* | [!a-z0-9]* | *[!a-z0-9-]*) die "Name: lower-case letters, digits and hyphens, starting with a letter or digit ($usage)" ;; esac
case "$number" in '' | [0-9][0-9]) ;; *) die "--number: two digits, 03 to 99" ;; esac
[ -z "$number" ] || [ "$((10#$number))" -ge 3 ] || die "--number: 03 to 99 (01 and 02 are the first project and the starter)"

root=$(cd "$(dirname "$0")/.." && pwd)
dist="$root/.env.dist"
[ -f "$dist" ] || die ".env.dist is missing in $root"
new_mode=''
if [ -z "$env_file" ]; then
	env_file=$root/.env
	if [ ! -f "$env_file" ]; then
		case "${DOCKER_MODE:-dev}" in dev | staging | prod) new_mode=${DOCKER_MODE:-dev} ;; esac
	fi
fi

if [ "$name" = basic ]; then
	info "Project basic is the starter itself: nothing to derive."
	exit 0
fi

# ---- helpers ---------------------------------------------------------------------------------------------------------
dist_value() { sed -n "s/^$1=//p" "$dist" | head -n 1 | sed -e 's/^"//' -e 's/"$//'; }
file_value() { [ -f "$env_file" ] && sed -n "s/^$1=//p" "$env_file" | tail -n 1 | sed -e 's/^"//' -e 's/"$//'; }
# at_default KEY: true when the file holds the starter's value (or no line at all) for KEY.
at_default() { local v; v=$(file_value "$1") || v=''; [ -z "$v" ] || [ "$v" = "$(dist_value "$1")" ]; }

# Dotted quad to integer, and the overlap of two CIDR ranges (Bash 3.2 arithmetic).
ip2int() { local IFS=.; set -- $1; echo $(($1 * 16777216 + $2 * 65536 + $3 * 256 + $4)); }
overlaps() { # $1, $2: CIDRs
	local a_ip=${1%/*} a_m=${1#*/} b_ip=${2%/*} b_m=${2#*/} a b
	a=$(ip2int "$a_ip"); b=$(ip2int "$b_ip")
	local a_end=$((a + (1 << (32 - a_m)) - 1)) b_end=$((b + (1 << (32 - b_m)) - 1))
	[ "$a" -le "$b_end" ] && [ "$b" -le "$a_end" ]
}

docker_ok=0
command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && docker_ok=1

used_ports() { # one host port per line: listening sockets and published container ports
	if command -v lsof >/dev/null 2>&1; then
		lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | sed -n 's/.*:\([0-9][0-9]*\) (LISTEN).*/\1/p'
	elif command -v ss >/dev/null 2>&1; then
		ss -ltn 2>/dev/null | sed -n 's/.*:\([0-9][0-9]*\)[[:space:]].*/\1/p'
	fi
	[ "$docker_ok" = 1 ] && docker ps --format '{{.Ports}}' 2>/dev/null | tr ',' '\n' | sed -n 's/^.*:\([0-9][0-9]*\)->.*/\1/p'
	return 0
}
used_subnets() { # Docker networks, stopped stacks included
	[ "$docker_ok" = 1 ] || return 0
	local ids
	ids=$(docker network ls -q 2>/dev/null) || return 0
	[ -z "$ids" ] || docker network inspect $ids --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' 2>/dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]+$'
	return 0
}

verified='yes'
[ "$docker_ok" = 1 ] || verified='no (no Docker: nothing was checked, pass --number and set EDGE_SUBNET by hand if in doubt)'

# ---- derive ----------------------------------------------------------------------------------------------------------
ports_default=0
[ "$(file_value NGINX_PORT)" = "$(dist_value NGINX_PORT)" ] || [ -z "$(file_value NGINX_PORT)" ] && ports_default=1
edge_default=0
at_default EDGE_SUBNET && at_default EDGE_CADDY_ADDR && at_default EDGE_NGINX_ADDR && edge_default=1

block='' edge_octet=''
if [ "$ports_default" = 1 ]; then
	if [ -n "$number" ]; then
		block=$((10#$number))
	else
		ports=$(used_ports | sort -u)
		n=3
		while [ "$n" -le 99 ]; do
			lo=$((10000 + n * 100)); hi=$((lo + 99))
			if ! printf '%s\n' "$ports" | awk -v lo="$lo" -v hi="$hi" '$1 >= lo && $1 <= hi { found = 1 } END { exit !found }'; then block=$n; break; fi
			n=$((n + 1))
		done
		[ -n "$block" ] || die "No free port block 1NN00-1NN99 (NN 03-99) on this host"
	fi
	[ "$block" -ge 10 ] || block="0$block"
fi
if [ "$edge_default" = 1 ]; then
	subnets=$(used_subnets)
	for o in 252 253 254 249 248 247 246 245 244 243 242 241 240; do
		busy=0
		for s in $subnets; do
			if overlaps "172.30.$o.0/29" "$s"; then busy=1; break; fi
		done
		if [ "$busy" = 0 ]; then edge_octet=$o; break; fi
	done
	[ -n "$edge_octet" ] || die "No free /29 for EDGE_SUBNET in 172.30.240.0-254.255 (every candidate overlaps a Docker network)"
fi

owner='' repo=''
if [ -n "$remote" ]; then
	path=${remote%.git}
	path=${path#*://}
	case "$path" in *:*) path=${path#*:} ;; *) path=${path#*/} ;; esac # scp-like git@host:owner/repo, or host/owner/repo
	path=${path#/}
	repo=${path##*/}; owner=${path%/*}; owner=${owner##*/}
	case "$owner$repo" in *[!A-Za-z0-9_.-]*) owner='' repo='' ;; esac
	[ -n "$owner" ] && [ -n "$repo" ] || { owner='' repo=''; info "Note: no owner/repository could be read from '$remote'; GITEA_OWNER/GITEA_REPO stay as they are."; }
fi

# ---- write -----------------------------------------------------------------------------------------------------------
if [ ! -f "$env_file" ]; then
	[ "$dry" = 1 ] || { (umask 077; cp "$dist" "$env_file") && chmod 600 "$env_file" || die "Cannot create $env_file"; }
	src=$dist
else
	src=$env_file
fi
tmp=$(mktemp "${TMPDIR:-/tmp}/project-env.XXXXXX") || die "Cannot create a temporary file"
trap 'rm -f "$tmp"' EXIT
NAME=$name BLOCK=$block EDGE=$edge_octet OWNER=$owner REPO=$repo MODE=$new_mode \
	D_APP=$(at_default APP_NAME && echo 1 || echo 0) D_IMG=$(at_default IMAGE_REPOSITORY && echo 1 || echo 0) \
	D_GITEA=$(at_default GITEA_OWNER && at_default GITEA_REPO && at_default GITEA_USER && echo 1 || echo 0) \
	perl -e '
	my ($n, $b, $e, $o, $r) = @ENV{qw(NAME BLOCK EDGE OWNER REPO)};
	my %seen;
	while (<>) {
		unless (/^\s*#/) {
			if ($ENV{D_APP} && s/^APP_NAME=.*/APP_NAME=$n/)                     { $seen{app}++ }
			if ($ENV{MODE} ne "" && s/^DOCKER_MODE=.*/DOCKER_MODE=$ENV{MODE}/)  { $seen{mode}++ }
			if ($ENV{D_IMG} && s/^IMAGE_REPOSITORY=.*/IMAGE_REPOSITORY=$n/)     { $seen{img}++ }
			if ($ENV{D_GITEA} && $o ne "" && s/^GITEA_OWNER=.*/GITEA_OWNER="$o"/)  { $seen{gitea}++ }
			if ($ENV{D_GITEA} && $o ne "" && s/^GITEA_REPO=.*/GITEA_REPO="$r"/)    { $seen{gitea}++ }
			if ($ENV{D_GITEA} && $o ne "" && s/^GITEA_USER=.*/GITEA_USER="$o"/)    { $seen{gitea}++ }
			# Only port keys and URLs: a secret value that happens to contain 102NN must stay (#1049).
			if ($b ne "" && /^[A-Z0-9_]*(?:PORT|_URL)=/)  { $seen{ports} += s/(?<![0-9])102([0-9][0-9])(?![0-9])/1${b}$1/g }
			if ($e ne "")  { $seen{edge}  += s/172\.30\.250\./172.30.$e./g }
		}
		print;
	}
	END { print STDERR join(" ", map { "$_=$seen{$_}" } sort keys %seen), "\n" }
' "$src" >"$tmp" 2>"$tmp.log" || { rm -f "$tmp.log"; die "Cannot derive the environment"; }
changes=$(cat "$tmp.log"); rm -f "$tmp.log"
if [ "$dry" = 0 ]; then
	cat "$tmp" >"$env_file" || die "Cannot write $env_file"
fi

# ---- report ----------------------------------------------------------------------------------------------------------
info "Local environment of $name ($env_file$([ "$dry" = 1 ] && echo ', dry run: nothing written')):"
info "  APP_NAME / IMAGE_REPOSITORY  $name"
[ "$new_mode" != dev ] || info "  DOCKER_MODE                  dev (local environment; for a server see docs/go-live.md)"
if [ -n "$block" ]; then
	info "  port block                   1${block}00-1${block}99 (nginx 1${block}00, Caddy 1${block}10, MCR 1${block}90; staging would use 2${block}00-2${block}99)"
else
	info "  port block                   kept: NGINX_PORT is already set to $(file_value NGINX_PORT)"
fi
if [ -n "$edge_octet" ]; then
	info "  EDGE_SUBNET                  172.30.$edge_octet.0/29 (Caddy .2, nginx .3)"
else
	info "  EDGE_SUBNET                  kept: $(file_value EDGE_SUBNET)"
fi
if [ -n "$owner" ]; then info "  Gitea repository             $owner/$repo"; fi
info "  backups                      $name-backup-<UTC time>-<engine>.tar.gz"
info "  checked against Docker/ports $verified"
info "  replaced per key             ${changes:-nothing (every value was set already)}"
info "Nothing but these values is written; secrets come from \`make setup\`. Pick another block with --number NN."
