<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Retention;

use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/** Append-only UUID outcome journal sharing Mail's backup snapshot lease. */
final readonly class FilesystemContactDeletionLedger implements ContactDeletionLedger
{
    private const int MAX_LEDGER_BYTES = 67108864;
    private const int MAX_LINE_BYTES = 256;

    /** @param (\Closure(resource): bool)|null $synchronizeDirectory Native directory sync; injectable for boundary tests. */
    public function __construct(#[Autowire('%app.mail_dir%')] private string $root, private ?\Closure $synchronizeDirectory = null)
    {
    }

    /** Where the journal lies. Whoever opens it looks at the file itself first: append and read here, and the record commands (#2600). */
    public function livePath(): string
    {
        return StoragePath::entry($this->root, 'deletions.jsonl');
    }

    public function beginDeletion(string $contactId, \DateTimeImmutable $at): string
    {
        if (!$this->validId($contactId)) {
            throw new \InvalidArgumentException('Invalid contact deletion identifier.');
        }

        $operationId = Uuid::v7()->toRfc4122();
        $this->append(['id' => $contactId, 'at' => $at->setTimezone(new \DateTimeZone('UTC'))->format(\DATE_ATOM), 'op' => $operationId, 'state' => 'pending']);

        return $operationId;
    }

    public function markCommitted(string $operationId): void
    {
        $this->outcome($operationId, 'committed');
    }

    public function markAborted(string $operationId): void
    {
        $this->outcome($operationId, 'aborted');
    }

    /** @return list<string> */
    public function entriesFrom(string $path): array
    {
        [$committed, $pending] = $this->read($path);

        if ([] !== $pending) {
            throw new \RuntimeException('Unresolved contact deletion operations require reconciliation against the original database.');
        }

        return $committed;
    }

    /** @return array<string, string> */
    public function pendingFrom(string $path): array
    {
        return $this->read($path)[1];
    }

    private function outcome(string $operationId, string $state): void
    {
        if (!$this->validId($operationId)) {
            throw new \InvalidArgumentException('Invalid contact deletion operation.');
        }

        $this->append(['op' => $operationId, 'state' => $state]);
    }

    /** @param array<string, string> $entry */
    private function append(array $entry): void
    {
        // A second name first: its message says what to do. A link or something else is refused by both.
        PrivateFiles::oneName(StoragePath::entry($this->root, '.snapshot.lock'), $this->livePath());
        StoragePath::file($this->root, 'deletions.jsonl');
        $lease = StoragePath::file($this->root, '.snapshot.lock');

        if (!is_dir($this->root) && !@mkdir($this->root, 0700, true) && !is_dir($this->root)) {
            throw new \RuntimeException('Private contact deletion storage is unavailable.');
        }
        $lock = LockFile::open($lease);

        if (false === $lock) {
            throw new \RuntimeException('Contact deletion journal lease is unavailable.');
        }

        try {
            @chmod($lease, 0600);
            $deadline = microtime(true) + 30;

            while (!flock($lock, LOCK_EX|LOCK_NB)) {
                if (microtime(true) >= $deadline) {
                    throw new \RuntimeException('Contact deletion journal lease timed out.');
                }
                usleep(10000);
            }
            // Again, because the wait can take up to half a minute.
            $path = StoragePath::file($this->root, 'deletions.jsonl');
            $file = @fopen($path, 'ab');

            if (false === $file) {
                throw new \RuntimeException('Contact deletion journal is unavailable.');
            }

            try {
                @chmod($path, 0600);

                if (!isset($entry['id'])) {
                    [, $pending, $outcome] = $this->read($path, $entry['op']);

                    if (null !== $outcome) {
                        if ($outcome !== $entry['state']) {
                            throw new \RuntimeException('Contact deletion outcome conflicts with its recorded state.');
                        }

                        // The previous append may have failed after file sync but before directory acknowledgment.
                        if (!fsync($file)) {
                            throw new \RuntimeException('Contact deletion journal write failed.');
                        }
                        $this->syncDirectories();

                        return;
                    }

                    if (!isset($pending[$entry['op']])) {
                        throw new \RuntimeException('Contact deletion operation is unavailable.');
                    }
                }
                $line = json_encode($entry, \JSON_THROW_ON_ERROR) . "\n";

                if (0 !== fseek($file, 0, \SEEK_END)) {
                    throw new \RuntimeException('Contact deletion journal seek failed.');
                }
                $offset = ftell($file);

                if (false === $offset || $offset < 0 || $offset + strlen($line) > self::MAX_LEDGER_BYTES) {
                    throw new \RuntimeException('Contact deletion journal is full.');
                }

                if (strlen($line) !== fwrite($file, $line) || !fflush($file) || !fsync($file)) {
                    ftruncate($file, $offset);
                    fflush($file);

                    throw new \RuntimeException('Contact deletion journal write failed.');
                }
                $this->syncDirectories();
            } finally {
                fclose($file);
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** @return array{list<string>, array<string, string>, string|null} */
    private function read(string $path, ?string $outcomeFor = null): array
    {
        if (is_link($path) || !is_file($path) || (fileperms($path) & 077) !== 0 || (function_exists('posix_geteuid') && fileowner($path) !== posix_geteuid())) {
            throw new \RuntimeException('A private regular contact deletion ledger is required.');
        }
        $file = @fopen($path, 'rb');

        if (false === $file) {
            throw new \RuntimeException('The contact deletion ledger could not be read.');
        }
        $ids = [];
        $pending = [];
        $seen = [];
        $outcome = null;

        try {
            $stat = fstat($file);

            if (false === $stat || $stat['size'] > self::MAX_LEDGER_BYTES) {
                throw new \RuntimeException('The contact deletion ledger exceeds the replay limit.');
            }

            while (false !== ($line = fgets($file, self::MAX_LINE_BYTES + 1))) {
                if (strlen($line) > self::MAX_LINE_BYTES || !str_ends_with($line, "\n")) {
                    throw new \RuntimeException('Invalid contact deletion ledger line.');
                }

                try {
                    $row = json_decode($line, true, 3, \JSON_THROW_ON_ERROR);
                } catch (\JsonException) {
                    throw new \RuntimeException('Invalid contact deletion ledger JSON.');
                }

                if (!is_array($row)) {
                    throw new \RuntimeException('Invalid contact deletion ledger entry.');
                }

                if (['id', 'at', 'op', 'state'] === array_keys($row)) {
                    if (!is_string($row['id']) || !$this->validId($row['id']) || !is_string($row['op']) || !$this->validId($row['op']) || !is_string($row['at']) || !$this->validUtcTime($row['at']) || 'pending' !== $row['state'] || isset($seen[$row['op']])) {
                        throw new \RuntimeException('Invalid contact deletion ledger operation.');
                    }
                    $seen[$row['op']] = true;
                    $pending[$row['op']] = $row['id'];
                } elseif (['op', 'state'] === array_keys($row)) {
                    if (!is_string($row['op']) || !$this->validId($row['op']) || !is_string($row['state']) || !isset($pending[$row['op']]) || !in_array($row['state'], ['committed', 'aborted'], true)) {
                        throw new \RuntimeException('Invalid contact deletion ledger outcome.');
                    }

                    if ($row['op'] === $outcomeFor) {
                        $outcome = $row['state'];
                    }

                    if ('committed' === $row['state']) {
                        $ids[$pending[$row['op']]] = true;
                    }
                    unset($pending[$row['op']]);
                } else {
                    throw new \RuntimeException('An ambiguous legacy contact deletion ledger cannot be replayed.');
                }
            }

            if (!feof($file) || ftell($file) !== $stat['size']) {
                throw new \RuntimeException('Contact deletion ledger read failed.');
            }
        } finally {
            fclose($file);
        }

        return [array_keys($ids), $pending, $outcome];
    }

    private function syncDirectories(): void
    {
        $directory = $this->root;

        while (true) {
            $stream = @fopen($directory, 'r');

            if (false === $stream) {
                throw new \RuntimeException('Contact deletion journal directory is unavailable.');
            }

            try {
                $synced = $this->synchronizeDirectory instanceof \Closure ? ($this->synchronizeDirectory)($stream) : @fsync($stream);

                if (!$synced) {
                    throw new \RuntimeException('Contact deletion journal directory sync failed.');
                }
            } finally {
                fclose($stream);
            }
            $parent = \dirname($directory);

            if ($parent === $directory) {
                return;
            }
            $directory = $parent;
        }
    }

    private function validId(string $id): bool
    {
        return 1 === preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/', $id);
    }

    private function validUtcTime(string $value): bool
    {
        $time = \DateTimeImmutable::createFromFormat(\DATE_ATOM, $value);

        return $time instanceof \DateTimeImmutable && str_ends_with($value, '+00:00') && $time->format(\DATE_ATOM) === $value;
    }
}
