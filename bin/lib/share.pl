# The one place that opens a file on the share with the backup copies (#2626), called by bin/lib/backup-copy.sh. The other machine can exchange a file for a
# link or a pipe at any moment, also between a look and the opening, it can make it longer while it is read, and it can stop to answer. So nothing is
# concluded from a name: a file is opened without following a link and without waiting for a pipe, then the open file itself has to be a regular one of the
# size that is expected, and everything is read from it. No shell and no dd can look at an open file. Perl with these modules is part of every Debian and
# Ubuntu (perl-base) and of macOS.
#   share.pl <answer> <all> place <directory>                             it can be entered, and no link leads to it
#   share.pl <answer> <all> read <directory> <name> head <bytes>          the first bytes of a file
#   share.pl <answer> <all> read <directory> <name> all <size|->          a file of this size; - for a person who knows no size
#   share.pl <answer> <all> read <directory> <name> tail <bytes> <size>   the last bytes of a file of this size
#   share.pl <answer> <all> store <directory> <name> <command...>         a new file with what the command prints; it is on the disk of the other machine then
#   share.pl <answer> <all> run <command...>                              any other command that touches the share
# <answer>: so many seconds may one answer of the other machine take, <all>: and so many everything. Then it ends with 142, also when a command cannot be
# stopped, because it waits for a machine that is gone. How long the reader of the output takes, or the command of "store", counts only for <all>.
# Such a program is not ended by any signal, and it keeps what it has open. If that were the output of this script, a shell that reads it would wait as
# long. So the process that is called here never touches the share: a child does everything and writes to it, and only it has the output of the caller.
# Exit codes of place and read: 3 no such directory, or it cannot be entered; 7 a link leads to it; 4 there is no such file; 5 it is a link or no regular
# file; 6 it is there and cannot be read; 10 it has another size. Of store: 11 no new file, 12 the command failed, 13 the disk does not take it. Everything
# else says nothing about the file.
use strict;
use warnings;
use Errno qw(EACCES EINTR ELOOP ENOENT ENXIO);
use Fcntl qw(O_CREAT O_EXCL O_NOFOLLOW O_NONBLOCK O_RDONLY O_WRONLY);    # a system without them ends here, and nothing is opened
use IO::Handle;
use POSIX qw(getcwd);

my ($answer, $all, $task, @rest) = @ARGV;
defined $task && $answer =~ /\A[1-9][0-9]*\z/ && $all =~ /\A[1-9][0-9]*\z/ or exit 2;
my $until = time + $all;
$SIG{ALRM} = $SIG{CHLD} = 'DEFAULT';
my $news = watched();                            # from here on this is the child
wait_for($answer);

if ($task eq 'run') { exit supervised($answer < $all ? $answer : $all, undef, @rest) }
my ($directory, $name, @how) = @rest;
opendir(my $caller, '.') or exit 9;              # the command of "store" has paths that begin here
defined $directory && chdir $directory or exit 3;
if ($task eq 'place') {
    my $real = getcwd();
    exit(defined $real && $real eq $directory ? 0 : 7);
}
defined $name && $name !~ m{/} && $name !~ /\A\.{0,2}\z/ && @how or exit 2;

if ($task eq 'store') {
    sysopen(my $file, $name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600) or exit 11;
    supervised($all, $file, @how) == 0 or exit 12;    # it runs where the caller is
    wait_for($all);
    $file->sync or exit 13;                      # a share says only here that it is full or gone
    exit 0;
}
$task eq 'read' or exit 2;
my ($part, $bytes, $size) = @how;
defined $bytes or exit 2;
sysopen(my $file, $name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK) or exit({ENOENT, 4, ELOOP, 5, ENXIO, 5, EACCES, 6}->{$! + 0} // 8);
-f $file or exit 5;                              # asks the open file, not the name
my $found = -s _;
if ($part eq 'all') { $size = $bytes = $bytes eq '-' ? $found : $bytes }
elsif ($part eq 'head') { $size = $found; $bytes = $size if $size < $bytes }
elsif ($part eq 'tail' && defined $size) { $bytes = $size if $size < $bytes }
else { exit 2 }
$found == $size or exit 10;
sysseek($file, $size - $bytes, 0) or exit 6 if $part eq 'tail';
if ($part eq 'all') {
    # It should come back from there and not from the memory of this host. Only advice: not every dd knows it.
    open(STDIN, '<&', $file) and system('dd iflag=nocache count=0 >/dev/null 2>&1');
}
my $left = $bytes;
while ($left > 0) {
    my $piece = piece($left < 1048576 ? $left : 1048576);
    length $piece or exit 10;                    # shorter than it was a moment ago
    $left -= length $piece;
    wait_for($all);
    while (length $piece) {
        my $sent = syswrite(STDOUT, $piece);
        defined $sent or exit 9;
        substr($piece, 0, $sent, '');
    }
}
exit($part ne 'head' && length piece(1) ? 10 : 0);    # one byte more: it has grown meanwhile

sub piece {
    wait_for($answer);
    defined sysread($file, my $piece, $_[0]) or exit 6;
    return $piece;
}

sub wait_for {    # the next step may take so many seconds, and never longer than there is time for everything
    my $rest = $until - time;
    exit 142 if $rest <= 0;
    $rest = $_[0] if $_[0] < $rest;
    announce($rest);
    alarm $rest;
}

sub announce { syswrite($news, "$_[0]\n") }    # the watching process hears for how many seconds it need not worry

sub watched {    # returns in the child. The process that was called passes its output on, and gives up when the child is silent for longer than it said
    my (%to, %from);
    for my $name (qw(out err news)) { pipe($from{$name}, $to{$name}) or exit 9 }
    defined(my $child = fork) or exit 9;
    if (!$child) {
        close $_ for values %from;
        open(STDOUT, '>&', $to{out}) && open(STDERR, '>&', $to{err}) or POSIX::_exit(9);
        close $to{$_} for qw(out err);
        return $to{news};                        # Perl closes it in every program that it starts, so its end is the end of the child
    }
    close $_ for values %to;
    local @SIG{qw(INT TERM HUP)} = (sub { kill $_[0], $child }) x 3;
    alarm $all + 20;                             # also when nobody takes the output
    my ($until, $ended) = (time + 5, 0);
    while (1) {
        my $open = '';
        vec($open, fileno $_, 1) = 1 for values %from;
        my $rest = $until - time;
        my $ready = select($open, undef, undef, $ended || $rest < 0 ? 0 : $rest);
        next if $ready < 0;                      # a signal
        if (!$ready) {
            last if $ended;                      # everything that the child has written was passed on
            kill 'KILL', $child;
            exit 142;
        }
        for my $name (grep { vec($open, fileno $from{$_}, 1) } keys %from) {
            my $got = sysread($from{$name}, my $text, 65536);
            if (!defined $got) { next if $!{EINTR}; exit 9 }    # an error is not the end
            if (!$got) {
                $ended = 1 if $name eq 'news';
                close delete $from{$name};
            }
            elsif ($name eq 'news') { $until = time + $1 + 5 if $text =~ /([0-9]+)\n\z/ }
            else { passed_on($name eq 'out' ? \*STDOUT : \*STDERR, $text) }
        }
        last if !%from;
    }
    alarm 5;                                     # its end can hang as well: it closes the file
    while (waitpid($child, 0) != $child) { $!{EINTR} or exit 9 }
    exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
}

sub passed_on {
    my ($to, $text) = @_;
    while (length $text) {
        my $sent = syswrite($to, $text);
        if (defined $sent) { substr($text, 0, $sent, '') }
        else { $!{EINTR} or exit 9 }
    }
}

sub supervised {    # a command with its time limit; its output goes to the file
    my ($seconds, $file, @command) = @_;
    my ($child, $late) = (undef, 0);
    alarm 0;
    defined($child = fork) or exit 9;
    if (!$child) {
        !$file or (chdir $caller and open(STDOUT, '>&', $file)) or POSIX::_exit(126);
        no warnings 'exec';
        exec {$command[0]} @command;
        POSIX::_exit(127);
    }
    local $SIG{ALRM} = sub { exit 142 if ++$late > 2; kill $late == 1 ? 'TERM' : 'KILL', $child; alarm 5 };
    local @SIG{qw(INT TERM HUP)} = (sub { kill $_[0], $child }) x 3;
    announce($seconds + 10);                     # two more times it is asked to end
    alarm $seconds;
    while (waitpid($child, 0) != $child) { $! == EINTR or exit 9 }
    my $state = $?;
    alarm 0;
    exit 142 if $late;
    return $state & 127 ? 128 + ($state & 127) : $state >> 8;
}
