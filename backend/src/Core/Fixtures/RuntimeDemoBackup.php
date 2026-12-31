<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Application\MediaWriteLock;
use Doctrine\DBAL\Connection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Reuses the host's archive/verification implementation without giving PHP Docker access. */
final readonly class RuntimeDemoBackup implements DemoBackup
{
    public function __construct(
        private Connection $connection,
        #[Autowire('%kernel.project_dir%/..')]
        private string $project,
        private MediaWriteLock $mediaLock,
    ) {
    }

    public function create(string $engine, string $database): string
    {
        $work = sys_get_temp_dir() . '/basic-fixture-backup-' . bin2hex(random_bytes(12));

        if (!mkdir($work, 0o700)) {
            throw new DemoBackupFailed('the temporary workspace could not be created', 'Backup workspace unavailable.');
        }

        try {
            foreach (['out', 'err'] as $file) {
                file_put_contents($work . '/' . $file, '');
                chmod($work . '/' . $file, 0o600);
            }
            $parameters = $this->connection->getParams();
            $env = getenv();
            $env['DB'] = $engine;
            $env['BACKUP_DIR'] = $this->project . '/backend/var/data/backups';
            $env['MEDIA_VOLUME_PATH'] = $this->project . '/backend/var/media';
            $env['MEDIA_LOCK_DIR'] = $this->mediaLock->directory();
            $env['MAIL_VOLUME_PATH'] = $this->project . '/backend/var/mail';
            $env['BACKUP_SQLITE_FILE'] = $database;
            $prefix = 'postgres' === $engine ? 'PG_' : 'DB_';
            $env[$prefix . 'HOST'] = $parameters['host'] ?? 'localhost';
            $env[$prefix . 'PORT'] = (string) ($parameters['port'] ?? ('postgres' === $engine ? 5432 : 3306));
            $env[$prefix . 'NAME'] = $database;
            $env[$prefix . 'USER'] = $parameters['user'] ?? '';
            $env[$prefix . 'PASSWORD'] = $parameters['password'] ?? '';
            $process = proc_open(['bash', $this->project . '/bin/backup.sh', '--runtime', '--db', $engine, '--result-file', $work . '/result'], [0 => ['file', '/dev/null', 'r'], 1 => ['file', $work . '/out', 'w'], 2 => ['file', $work . '/err', 'w']], $pipes, $this->project, $env);

            if (!\is_resource($process)) {
                throw new DemoBackupFailed('the backup script could not be started');
            }
            $exit = proc_close($process);

            if (0 !== $exit) {
                $stderr = file_get_contents($work . '/err');

                throw DemoBackupFailed::fromOutput(false === $stderr ? '' : $stderr, $exit);
            }
            $result = is_file($work . '/result') ? file_get_contents($work . '/result') : false;
            $path = false === $result ? false : realpath(trim($result));
            $directory = realpath($env['BACKUP_DIR']);

            if (false === $path || false === $directory || !str_starts_with($path, $directory . '/') || !is_file($path)) {
                throw new DemoBackupFailed('the backup script reported success but published no archive in the private backup directory', 'Backup result unavailable.');
            }

            return $path;
        } finally {
            foreach (['out', 'err', 'result'] as $file) {
                if (is_file($work . '/' . $file)) {
                    unlink($work . '/' . $file);
                }
            }
            rmdir($work);
        }
    }
}
