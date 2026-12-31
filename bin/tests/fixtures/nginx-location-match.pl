use strict;
use warnings;

my ($pattern, $path) = @ARGV;
defined($pattern) && defined($path) or die "Usage: nginx-location-match.pl <pattern> <path>\n";
exit($path =~ /$pattern/ ? 0 : 1);
