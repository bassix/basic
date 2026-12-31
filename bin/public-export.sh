#!/bin/bash
# Writes the public tree of a release into an empty directory and refuses it when something private is left (#1997).
# Usage: bin/public-export.sh <tag|commit> <empty directory> [--names <file>]
#        bin/public-export.sh --verify <tag|commit> <checkout> [<commit of the checkout>] [--names <file>]
#   <empty directory>  is created when it is missing; it stays empty when the export is refused
#   --verify           makes and checks an export of its own in a directory nobody else knows, and compares what is staged in the checkout
#                      (or the tree of its commit) with it, file by file: path, mode and content. Any difference stops. So neither a file
#                      that lay in the checkout nor one that came into the exported directory afterwards is published.
#   --names            private list of forbidden names, default $PUBLIC_EXPORT_NAMES, else .public-names.local (ignored by Git)
# It copies and compares files only: no commit, no push, no network. The next steps are in docs/release.md, "Publish on GitHub".
#
# The list never enters the repository, because it would publish the names it protects. Format: UTF-8, comments with #, one line
# `entries: <number>`, then one Perl regular expression per line (case does not matter, a blank also matches a line break). A missing or
# empty list, a wrong number and an invalid expression refuse the export. A finding names file, line and the number of the entry, never the
# text. A path can hold a name as well, so the word with the match is replaced in it: docs/[name 3].md. Nothing else of a file is printed.
# The rules without names are below: private network addresses, home directories, free mail providers, private files, secrets (gitleaks).
#
# How something could get past, and what happens: a name over two lines or with a soft hyphen is found; a file that is neither UTF-8 text
# nor a known picture, font or film (UTF-16, an archive, a PDF) is refused; so are compressed texts inside of a picture and a link that
# leaves the tree; a git attribute that changes the archive is noticed, because the tree is compared with the commit. In pictures, fonts and
# films only the bytes are searched: they are listed on stdout, and a person has to look at them. A name in Base64 stays unseen.
set -u
set -o pipefail
. "$(dirname "$0")/lib/common.sh"
usage='Usage: bin/public-export.sh <tag|commit> <empty directory> [--names <file>]
       bin/public-export.sh --verify <tag|commit> <checkout> [<commit of the checkout>] [--names <file>]'

# Left out, with the reason. Everything else is public: prefer a neutral word in the source to a new line here.
EXCLUDED=(
	':(exclude,glob)docs/qa/v*.md' # records of our own acceptance runs; docs/qa/README.md with the format stays
)
# A link to one of these files would be dead in the public tree.
EXCLUDED_LINK='\]\([^)\s]*\bqa/v\d[^)\s]*\.md'

verify=0
[ "${1:-}" != --verify ] || { verify=1; shift; }
names=${PUBLIC_EXPORT_NAMES:-$BASIC_ROOT/.public-names.local}
args=()
while [ $# -gt 0 ]; do
	case "$1" in
	--names) [ $# -ge 2 ] || die "$usage"; names=$2; shift 2 ;;
	'' | -*) die "$usage" ;;
	*) args+=("$1"); shift ;;
	esac
done
[ "${#args[@]}" -eq 2 ] || { [ "$verify" = 1 ] && [ "${#args[@]}" -eq 3 ]; } || die "$usage"
require_cmd git perl jq gitleaks tar

[ -f "$names" ] || die "the private list of names is missing: $names (format: head of bin/public-export.sh)"
stated=$(sed -nE 's/^entries:[[:space:]]*([0-9]+)[[:space:]]*$/\1/p' "$names")
[[ "$stated" =~ ^[1-9][0-9]*$ ]] || die "$names must hold exactly one line 'entries: <number>', and the number must not be 0"
found=$(grep -cvE '^[[:space:]]*(#|$)|^entries:' "$names")
[ "$found" = "$stated" ] || die "$names states $stated entries and holds $found"

rev=${args[0]}
commit=$(git -C "$BASIC_ROOT" rev-parse -q --verify "$rev^{commit}") || die "$rev is no tag or commit of this repository"
if [ "$verify" = 1 ]; then
	checkout=${args[1]}
	[ "$(git -C "$checkout" rev-parse --is-inside-work-tree 2>/dev/null)" = true ] || die "the second argument is no checkout"
	work=$(mktemp -d "${TMPDIR:-/tmp}/public-export.XXXXXX") || exit 1
else
	target=${args[1]}
	if [ -e "$target" ]; then
		[ -d "$target" ] && [ ! -L "$target" ] || die "$target is not a directory"
		[ -z "$(ls -A "$target")" ] || die "$target is not empty"
	fi
	parent=$(dirname "$target")
	mkdir -p "$parent" || exit 1
	work=$(mktemp -d "$(cd "$parent" && pwd)/.public-export.XXXXXX") || die "cannot create a work directory in $parent"
fi
tree="$work/tree"
mkdir "$tree" || exit 1
trap 'rm -rf "$work"' EXIT

# The rules and shown(), the only way a path may be printed. Every part below loads this file: perl <part> <tree> <names> <this file>.
cat >"$work/rules.pl" <<'PERL'
use strict; use warnings; use Encode (); use Unicode::Normalize ();
our (@names, $private, $sample, $home, $person, $freemail, $tree);
# Text as people read it: one form for each letter, no invisible characters, one kind of line end.
sub clean {
	my $text = Unicode::Normalize::NFC($_[0]);
	$text =~ s/[\x{AD}\x{200B}-\x{200D}\x{2060}\x{FEFF}]//g;
	$text =~ s/\r\n?/\n/g;
	return $text;
}
sub readable { return clean(Encode::decode('UTF-8', $_[0])); }
($tree, my $list) = @ARGV;
open my $in, '<', $list or die "cannot read the list of names\n";
my $entry = 0;
while (<$in>) {
	s/[\r\n]+$//;
	next if /^\s*(#|$)/ || /^entries:/;
	$entry++;
	my $line = eval { clean(Encode::decode('UTF-8', $_, Encode::FB_CROAK)) };
	die "entry $entry of the list of names is no UTF-8\n" unless defined $line;
	die "entry $entry of the list of names: use ^ and \$ instead of \\A and \\z\n" if $line =~ /\\[AzZ]/;
	$line =~ s/(?<!\\) +/\\s+/g;
	my $re = eval { no warnings; qr/$line/im };
	die "entry $entry of the list of names is no valid expression\n" unless defined $re;
	die "entry $entry of the list of names matches everything\n" if '' =~ $re;
	push @names, $re;
}
# Documentation and test addresses are listed one by one; any other private address may be a real one.
my $octet = qr/(?:25[0-5]|2[0-4]\d|1?\d?\d)/;
$private = qr/(?<![\d.])((?:10\.$octet|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.$octet\.$octet)(?![\d.]*\d)/;
$sample = qr/^(?:172\.30\.|192\.168\.122\.|192\.168\.1\.|10\.0\.0\.|10\.99\.0\.|10\.9\.9\.9$|172\.19\.0\.|172\.22\.0\.|172\.31\.254\.|192\.168\.254\.|172\.16\.0\.0$|192\.168\.0\.0$)/;
$home = qr#(?<![\w.}])/(?:Users|home)/([A-Za-z][\w.-]*)(?=/)#;
$person = qr/^(?:some(?:one|body)|user|you|x|other|example|deploy|runner|node|canary[\w-]*)$/i;
$freemail = qr/(?<![\w.+-])(?!(?:mailer-daemon|somebody)\@)[\w.+-]+\@(?:gmail|googlemail|gmx|web|t-online|icloud|me|outlook|hotmail|live|yahoo|proton|protonmail|posteo|freenet|mailbox)\.(?:com|net|de|org|me|ch|at)\b/i;
# Replaces the whole word around a match: the rest of a name tells it as well. What still matches afterwards hides the whole path.
sub shown {
	my $path = readable($_[0]);
	my $n = 0;
	for my $re (@names) { $n++; $path =~ s/[\w-]*$re[\w-]*/[name $n]/g; }
	$path =~ s/$freemail/[mail address]/g;
	$path =~ s/$private/[address]/g;
	$path =~ s{$home}{/[home]}g;
	$path =~ s/[[:cntrl:]]/?/g;
	$n = 0;
	for my $re (@names) { $n++; return "[path hidden, entry $n]" if $path =~ $re; }
	return Encode::encode('UTF-8', $path);
}
# A message of Perl itself may hold a path.
$SIG{__WARN__} = sub { print STDERR "a file or directory of the tree could not be read\n" };
1;
PERL

# Compares the files of the tree with a list `git ls-files -s -z` or `git ls-tree -r -z` on stdin: path, mode and content.
cat >"$work/compare.pl" <<'PERL'
use strict; use warnings; use File::Find; use Digest::SHA;
our $tree;
do $ARGV[2] or die $@ || "the rules cannot be read\n";
my (%want, %is);
local $/ = "\0";
binmode STDIN;
while (my $line = <STDIN>) {
	chomp $line;
	# ls-files: mode, hash, stage; ls-tree: mode, type, hash
	my ($mode, $hash, $path) = $line =~ /^(\d+) (?:blob |commit )?([0-9a-f]{40,64})(?: 0)?\t(.+)$/s or die "a line of git is not understood\n";
	$want{$path} = "$mode $hash";
}
die "git names no file\n" unless %want;
my $bits = (values %want)[0] =~ / [0-9a-f]{64}$/ ? 256 : 1;
find({ no_chdir => 1, wanted => sub {
	my $path = $_;
	return if -d $path && !-l $path;
	(my $file = $path) =~ s{^\Q$tree\E/+}{};
	my ($mode, $content);
	if (-l $path) { ($mode, $content) = ('120000', readlink $path); }
	else { $mode = -x $path ? '100755' : '100644'; open my $h, '<:raw', $path or die "cannot read " . main::shown($file) . "\n"; local $/; $content = <$h> // ''; }
	$is{$file} = "$mode " . Digest::SHA->new($bits)->add('blob ' . length($content) . "\0" . $content)->hexdigest;
} }, $tree);
my $bad = 0;
for my $path (sort keys %{{ %want, %is }}) {
	my $what = !exists $is{$path} ? 'only in Git, not in the export' : !exists $want{$path} ? 'only in the export, not in Git' : $want{$path} ne $is{$path} ? 'other content or mode' : next;
	$bad++;
	print STDERR main::shown($path), ": $what\n";
}
print scalar(keys %is), "\n";
exit($bad ? 3 : 0);
PERL

# The messages of git and tar would name files, so they are not shown.
git -C "$BASIC_ROOT" archive --format=tar "$commit" -- . "${EXCLUDED[@]}" 2>/dev/null | tar -x -f - -C "$tree" 2>/dev/null || die "the tree of $rev cannot be read"
# An attribute (export-ignore, export-subst), a submodule or two names that differ in case only would change the tree without a word.
GIT_INDEX_FILE="$work/index" git -C "$BASIC_ROOT" read-tree "$commit" &&
	GIT_INDEX_FILE="$work/index" git -C "$BASIC_ROOT" ls-files -s -z --full-name -- ":(top)" "${EXCLUDED[@]}" >"$work/list" || die "the files of $rev cannot be listed"
files=$(perl "$work/compare.pl" "$tree" "$names" "$work/rules.pl" <"$work/list") || die "the archive of $rev differs from the commit; nothing was exported"

# One line per finding: file, line number, rule. Every match in the whole file counts, also one over several lines.
cat >"$work/scan.pl" <<'PERL'
use strict; use warnings; use File::Find; use Encode ();
our (@names, $private, $sample, $home, $person, $freemail, $tree);
my (undef, undef, $rules, $link, $unread) = @ARGV;
do $rules or die $@ || "the rules cannot be read\n";
my $count = 0;
my @rules = (["link to a file that is left out", qr/$link/], map { $count++; ["forbidden name (entry $count of the private list)", $_] } @names);
my $foreign = qr{(?:^|/)(?:composer\.lock|yarn\.lock|OFL\.txt|third-party-dependencies\.md)$}; # names of upstream authors
# Known by their first bytes, not by their ending. Everything else has to be UTF-8 text.
my $media = qr/^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|RIFF....WEBP|\x00\x00\x01\x00|wOF2|\x00\x00\x00.ftyp)/s;
open my $list, '>', $unread or die "cannot write the list of files that are no text\n";
my ($files, $bad) = (0, 0);
sub report { my ($f, $n, $r) = @_; $bad++; print shown($f), ":$n: $r\n"; }
# A PNG can hold its texts compressed.
sub packed_text {
	my ($data, $at) = ($_[0], 8);
	while ($at + 8 <= length $data) {
		my ($size, $type) = unpack 'N a4', substr $data, $at, 8;
		return 1 if $type eq 'zTXt' || ($type eq 'iTXt' && substr($data, $at + 8, $size) =~ /^[^\x00]*\x00\x01/);
		$at += 12 + $size;
	}
	return 0;
}
# search <file> <text> <where>: in a content the line number comes from the offset of the match; a path has the number 0.
sub search {
	my ($file, $text, $path) = @_;
	my (%seen, @found);
	my $line = sub { return 0 if $path; my $at = $_[0]; return 1 + (substr($text, 0, $at) =~ tr/\n//); };
	my $add = sub { my ($n, $rule) = @_; report($file, $n, $rule . ($path ? ' in the path' : '')) unless $seen{"$n $rule"}++; };
	for my $rule (@rules) { while ($text =~ /$rule->[1]/g) { $add->($line->($-[0]), $rule->[0]); } }
	while ($text =~ /$private/g) { my $at = $-[0]; $add->($line->($at), 'private network address') unless $1 =~ $sample; }
	while ($text =~ /$home/g) { my $at = $-[0]; $add->($line->($at), 'home directory of a person') unless $1 =~ $person; }
	if ($file !~ $foreign) { while ($text =~ /$freemail/g) { $add->($line->($-[0]), 'address at a free mail provider'); } }
}
find({ no_chdir => 1, wanted => sub {
	my $path = $_;
	return if -d $path && !-l $path;
	(my $file = $path) =~ s{^\Q$tree\E/+}{};
	$files++;
	report($file, 0, "private file") if $file =~ m{(?:^|/)(?:\.env(?!\.dist$)[^/]*|\.accounts(?!\.dist\.json$)[^/]*|[^/]*names\.local|id_(?:rsa|ed25519)[^/]*|[^/]*\.(?:pem|p12|kdbx))$|^ai-log/} && $file !~ m{^backend/\.env(?:\.dev|\.test)?$};
	search($file, readable($file), 1);
	my $content;
	if (-l $path) {
		$content = readlink $path;
		my $depth = () = $file =~ m{/}g;
		for my $part (split m{/}, $content) { $depth += $part eq '..' ? -1 : $part eq '' || $part eq '.' ? 0 : 1; last if $depth < 0; }
		report($file, 0, 'link that leaves the tree') if $content =~ m{^/} || $depth < 0;
	}
	else { open my $h, '<:raw', $path or die "cannot read " . shown($file) . "\n"; local $/; $content = <$h> // ''; }
	my $text = $content =~ /\0/ ? undef : eval { Encode::decode('UTF-8', my $copy = $content, Encode::FB_CROAK) };
	if (defined $text) { search($file, clean($text), 0); return; }
	if ($content =~ $media) {
		print $list shown($file), "\n";
		report($file, 0, 'compressed text in a picture') if $content =~ /^\x89PNG/ && packed_text($content);
	}
	else { report($file, 0, 'neither UTF-8 text nor a known picture, font or film: it cannot be checked'); }
	# Descriptions in pictures are often plain text or UTF-16, which is plain text with a zero byte beside each letter.
	(my $narrow = $content) =~ tr/\0//d;
	search($file, readable($_), 0) for $content, $narrow;
} }, $tree);
close $list or die "cannot write the list of files that are no text\n";
print STDERR "$files\n";
exit($bad ? 3 : 0);
PERL
red=0
perl "$work/scan.pl" "$tree" "$names" "$work/rules.pl" "$EXCLUDED_LINK" "$work/unread" >"$work/findings" 2>"$work/scanned"
case $? in
0) ;;
3) red=1 ;;
*) cat "$work/scanned" >&2; die "the check for private content did not end; nothing was exported" ;;
esac
[ "$files" -gt 0 ] && [ "$(cat "$work/scanned")" = "$files" ] || die "the check did not read every file ($(cat "$work/scanned") of $files); nothing was exported"

config=()
[ ! -f "$tree/.gitleaks.toml" ] || config=(--config "$tree/.gitleaks.toml")
(cd "$tree" && gitleaks dir --no-banner --redact --log-level error --exit-code 3 ${config[@]+"${config[@]}"} \
	--report-format json --report-path "$work/secrets.json" .) >"$work/gitleaks" 2>&1
case $? in
0) ;;
3)
	red=1
	jq -er '.[] | "\(.StartLine)\t\(.RuleID)\t\(.File | gsub("[\\n\\t]"; "?"))"' "$work/secrets.json" |
		perl -e 'do $ARGV[2] or die "the rules cannot be read\n"; while (<STDIN>) { chomp; my ($n, $rule, $file) = split /\t/, $_, 3; print shown($file), ":$n: secret ($rule)\n"; }' \
			"$tree" "$names" "$work/rules.pl" >>"$work/findings" || die "gitleaks found a secret, but its report is not readable; nothing was exported"
	;;
*) die "gitleaks did not end; nothing was exported" ;;
esac
if [ "$red" = 1 ]; then
	LC_ALL=C sort -u "$work/findings" >&2
	die "$rev is not ready for the public: $(LC_ALL=C sort -u "$work/findings" | grep -c .) findings above; nothing was exported"
fi

if [ "$verify" = 1 ]; then
	if [ "${#args[@]}" -eq 3 ]; then
		what="the tree of ${args[2]}"
		tree_of=$(git -C "$checkout" rev-parse -q --verify "${args[2]}^{commit}") || die "${args[2]} is no commit of the checkout"
		git -C "$checkout" ls-tree -r -z --full-tree "$tree_of" >"$work/list" || die "the commit cannot be read"
	else
		what='what is staged'
		git -C "$checkout" ls-files -s -z >"$work/list" || die "the index of the checkout cannot be read"
	fi
	files=$(perl "$work/compare.pl" "$tree" "$names" "$work/rules.pl" <"$work/list") || die "$what differs from the export of $rev; commit and push nothing, begin again in a new, empty directory"
	info "$what is the export of $rev, file by file: $files files with the same path, mode and content."
	exit 0
fi

LC_ALL=C sort "$work/unread" >"$work/unread.sorted" || die "the list of files that are no text cannot be read"
rmdir "$target" 2>/dev/null || true
mv "$tree" "$target" || die "cannot write $target"
cat "$work/unread.sorted"
info "Public tree of $rev ($(git -C "$BASIC_ROOT" rev-parse --short=12 "$commit")): $files files in $target, checked with $stated names. Nothing was published."
info "Left out: $(git -C "$BASIC_ROOT" ls-tree -r --name-only "$commit" -- docs/qa | grep -c '^docs/qa/v[^/]*\.md$') records of our own acceptance runs (docs/qa/v*.md)."
info "Pictures, fonts and films: $(grep -c . "$work/unread.sorted"), listed on stdout. Only their bytes were searched: look at those that are new."
