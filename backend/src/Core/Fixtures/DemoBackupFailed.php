<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/**
 * A demo backup did not complete. `$cause` is a short, fixed phrase chosen from an allowlist (never text taken from a tool's
 * output), so it may be printed to the operator: it cannot carry a password, a DSN, a host or a path.
 */
final class DemoBackupFailed extends \RuntimeException
{
    /**
     * Stderr patterns of bin/backup.sh (its `backup: <message>` lines) mapped to a fixed phrase. The first match wins.
     * A `%s` receives only the fixed alternatives captured by the pattern itself.
     *
     * @var array<string, string>
     */
    private const array CAUSES = [
        '/^(sqlite|mariadb|postgres) dump failed \((database busy or locked|authentication refused|connection failed)\)$/' => 'the %s dump failed: %s',
        '/^(sqlite|mariadb|postgres) dump failed$/'                                                                        => 'the %s dump failed',
        '/ dump is empty or not parseable$/'                                                                               => 'the database dump is empty or not parseable (verification failed)',
        '/content differs from the manifest|manifest is not valid/'                                                        => 'a file changed while the archive was written; run again',
        '/^(media|mail)-write lock/'                                                                                       => 'the %s-write lock was unavailable or expired',
        '/backup directory .* (not owned|accessible to group)/'                                                            => 'the private backup directory has the wrong owner or permissions',
        '/^cannot (create|check) .*(backup directory|work directory|temporary archive)|^cannot create \S+$/'               => 'the private backup directory is not writable',
        '/already exists|cannot publish/'                                                                                  => 'another backup wrote the same archive name; run again',
        '/^unverified recovery snapshot/'                                                                                  => 'check the installed schema and run make seed on a migrated development database before retrying',
        '/^damaged privacy journal/'                                                                                       => 'repair the damaged list shown by bin/backup.sh before retrying',
        '/^cannot verify the installation/'                                                                                => 'check database access and the PHP image with its dependencies',
        '/migration/'                                                                                                      => 'the migration state could not be read',
        '/^the (?:media|mail) storage holds a link|^the media or the mail storage was moved/'                              => 'the media or the mail storage holds a link or a special file, or was moved; run bin/backup.sh to see which',
        '/^cannot (?:check|read) (?:the )?(?:media|private mail|mail)/'                                                    => 'media or mail storage is not readable',
        '/writing the archive failed|archive is not readable|listing the|sorting the|cannot read /'                        => 'the archive could not be written or read back (disk space?)',
        '/^jq is required/'                                                                                                => 'jq is missing',
    ];

    public function __construct(public readonly string $cause, string $message = 'Backup did not complete.')
    {
        parent::__construct($message);
    }

    /** @param string $stderr the stderr of bin/backup.sh; only its last lines are looked at and none is ever returned */
    public static function fromOutput(string $stderr, int $exitCode): self
    {
        $lines = array_reverse(explode("\n", substr($stderr, -8192)));

        foreach ($lines as $line) {
            if (!str_starts_with($line, 'backup: ')) {
                continue;
            }
            $message = substr($line, 8);

            foreach (self::CAUSES as $pattern => $phrase) {
                if (1 === preg_match($pattern, $message, $found)) {
                    return new self(\sprintf('%s (exit code %d)', \sprintf($phrase, ...\array_slice($found, 1)), $exitCode));
                }
            }
        }

        return new self(\sprintf('the backup script exited with code %d and gave no known cause', $exitCode));
    }
}
