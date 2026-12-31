<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Shared\Infrastructure\Persistence\Contention;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\Exception\LockAcquiringException;
use Symfony\Component\Lock\Exception\LockConflictedException;

/** Upload diagnostics never include SQL, parameters, filenames, external paths or arbitrary exception text. */
final class MediaImportFailure
{
    /** @var \WeakMap<\Throwable, true>|null */
    private static ?\WeakMap $logged = null;

    /** The pipeline and its outer upload transaction may observe the same failure. */
    public static function logOnce(LoggerInterface $logger, \Throwable $error): void
    {
        self::$logged ??= new \WeakMap();

        if (isset(self::$logged[$error])) {
            return;
        }
        $logger->error('Media import failed.', self::context($error));
        self::$logged[$error] = true;
    }

    /**
     * Whether the same upload would go through a moment later. The database is asked through the helper of #3082 at
     * every link: an upload queues its conversion inside its transaction, and a deadlock at that insert arrives on
     * MariaDB without the deadlock itself, as the failed rollback of the transport inside a TransportException.
     */
    public static function transient(\Throwable $error): bool
    {
        for ($cause = $error; $cause instanceof \Throwable; $cause = $cause->getPrevious()) {
            if (Contention::in($cause) || $cause instanceof LockAcquiringException || $cause instanceof LockConflictedException) {
                return true;
            }
        }

        return false;
    }

    /** @return array{event: string, causes: list<array{class: class-string<\Throwable>, diagnostic: string}>} */
    public static function context(\Throwable $error): array
    {
        $causes = [];

        for ($cause = $error; $cause instanceof \Throwable; $cause = $cause->getPrevious()) {
            // Keep only known technical phrases: driver messages can otherwise contain the entire SQL statement
            // and its values, and filesystem messages can contain the operator's original upload path.
            $diagnostic = '[redacted]';

            foreach (['database is locked', 'database table is locked', 'deadlock', 'lock wait timeout', 'savepoint', 'Permission denied', 'No space left on device', 'Read-only file system', 'No such file or directory', 'Input/output error', 'Image import failed.', 'Image metadata unavailable.', 'Site settings are required for media import.'] as $safe) {
                if (str_contains(strtolower($cause->getMessage()), strtolower($safe))) {
                    $diagnostic = $safe;

                    break;
                }
            }
            $causes[] = ['class' => $cause::class, 'diagnostic' => $diagnostic];
        }

        return ['event' => 'media_import_failed', 'causes' => $causes];
    }
}
