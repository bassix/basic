<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\Upgrade\BackupEvidence;
use App\Core\Blog\Application\Upgrade\BackupRefused;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/**
 * The evidence of R-32-71 inside the PHP container, where `bin/backup.sh` cannot run (no Docker): the newest archive of
 * `bin/backup.sh` in the backup directory must be of this engine, recorded after the last migration that ran here and
 * finished within `$maxAgeMinutes`. `bin/backup.sh` publishes an archive only after it unpacked and verified it (every
 * SHA-256, a parseable dump) and writes its SHA-256 into `<archive>.sha256`. The conversion cannot be undone without this
 * archive, so the checksum is compared here, over the whole file. Of the content only the manifest, the first entry, is read.
 */
final readonly class ArchiveBackupEvidence implements BackupEvidence
{
    public function __construct(private Connection $connection, private Clock $clock, private string $directory, private string $appName = 'basic', private int $maxAgeMinutes = 60)
    {
    }

    public function verified(): string
    {
        $engine = $this->engine();
        $newest = null;
        $newestStamp = '';
        $names = is_dir($this->directory) ? scandir($this->directory) : false;

        foreach (false === $names ? [] : $names as $name) {
            if (1 === preg_match('/^' . preg_quote($this->appName, '/') . '-backup-(\d{8}T\d{6}Z)-' . $engine . '\.tar\.gz$/D', $name, $match) && $match[1] > $newestStamp) {
                $newest = $name;
                $newestStamp = $match[1];
            }
        }

        if (null === $newest) {
            throw new BackupRefused(\sprintf('No %s backup archive found in %s. Run bin/backup.sh --container first, or pass --skip-backup.', $engine, $this->directory));
        }
        $this->unchanged($newest);
        $manifest = $this->manifest($this->directory . '/' . $newest);
        $finished = \is_string($manifest['finished_at'] ?? null) ? date_create_immutable($manifest['finished_at']) : false;
        $latest = $this->connection->fetchOne('SELECT MAX(version) FROM doctrine_migration_versions');
        $age = $finished instanceof \DateTimeImmutable ? ($this->clock->now()->getTimestamp() - $finished->getTimestamp()) / 60 : null;

        if ('basic bin/backup.sh' !== ($manifest['generator'] ?? null) || $engine !== ($manifest['engine'] ?? null) || !\is_array($manifest['files'] ?? null)) {
            throw new BackupRefused($newest . ' is not a manifest of bin/backup.sh for ' . $engine . '.');
        }

        if (null === $age || $age > $this->maxAgeMinutes || $age < -5) {
            throw new BackupRefused(\sprintf('The newest backup %s is older than %d minutes. Run bin/backup.sh --container again, or pass --skip-backup.', $newest, $this->maxAgeMinutes));
        }

        if (($manifest['doctrine_migration'] ?? null) !== $latest) {
            throw new BackupRefused($newest . ' was taken before the latest migration; back up again.');
        }

        return $newest;
    }

    private function unchanged(string $archive): void
    {
        $path = $this->directory . '/' . $archive;
        $note = is_file($path . '.sha256') ? file_get_contents($path . '.sha256') : false;

        if (false === $note || 1 !== preg_match('/^([0-9a-f]{64})  ' . preg_quote($archive, '/') . '$/m', $note, $written)) {
            throw new BackupRefused($archive . ' has no readable checksum beside it, so nobody can tell whether it is whole. Run bin/backup.sh --container again, or pass --skip-backup.');
        }
        $actual = @hash_file('sha256', $path);

        if (false === $actual || !hash_equals($written[1], $actual)) {
            throw new BackupRefused($archive . ' differs from its checksum: it is cut or changed. Run bin/backup.sh --container again, or pass --skip-backup.');
        }
    }

    private function engine(): string
    {
        $platform = $this->connection->getDatabasePlatform();

        return $platform instanceof SQLitePlatform ? 'sqlite' : ($platform instanceof PostgreSQLPlatform ? 'postgres' : 'mariadb');
    }

    /** @return array<string, mixed> */
    private function manifest(string $archive): array
    {
        $handle = @fopen('compress.zlib://' . $archive, 'rb');

        if (false === $handle) {
            throw new BackupRefused('The archive ' . basename($archive) . ' is not readable.');
        }
        $header = stream_get_contents($handle, 512);
        $size = \is_string($header) && 512 === \strlen($header) && 'manifest.json' === rtrim(substr($header, 0, 100), "\0") ? octdec(trim(substr($header, 124, 12), "\0 ")) : 0;
        $json = \is_int($size) && $size > 0 && $size <= 16_000_000 ? stream_get_contents($handle, $size) : false;
        fclose($handle);
        $manifest = \is_string($json) ? json_decode($json, true, 8) : null;

        if (!\is_array($manifest)) {
            throw new BackupRefused('The archive ' . basename($archive) . ' has no readable manifest.json.');
        }

        return $manifest;
    }
}
