<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Retention;

use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use Symfony\Component\DependencyInjection\Attribute\Exclude;

/** Private JSON lines on the mail volume, appended under the journal's lease and flushed to disk. */
#[Exclude]
final readonly class FilesystemErasureLedger
{
    private const int MAX_BYTES = 67108864;
    private const int MAX_LINE = 128;
    private const string ID = '/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D';

    /** @param list<string> $kinds the words this ledger may say about what an id was, and no other: a damaged one is refused, never guessed */
    public function __construct(private string $root, private string $filename, private int $leaseWait = 30, private array $kinds = [])
    {
    }

    /** Where the journal lies. Whoever opens it looks at the file itself first: record and idsFrom here, and the record commands (#2600). */
    public function livePath(): string
    {
        return StoragePath::entry($this->root, $this->filename);
    }

    /**
     * @param ?int    $wait seconds for the lease, instead of the ones of this ledger
     * @param ?string $as   what the id was when it was erased, if that decides what else goes; one of the words of this ledger
     */
    public function record(string $id, \DateTimeImmutable $at, ?int $wait = null, ?string $as = null): void
    {
        if (1 !== preg_match(self::ID, $id) || (null !== $as && !\in_array($as, $this->kinds, true))) {
            throw new \InvalidArgumentException('Invalid erasure identifier.');
        }

        $entry = ['id' => $id, 'at' => $at->setTimezone(new \DateTimeZone('UTC'))->format(\DATE_ATOM)] + (null === $as ? [] : ['as' => $as]);
        $line = json_encode($entry, JSON_THROW_ON_ERROR) . "\n";
        $this->append($line, $wait);
    }

    /** The owning adapter validates its additional event types before appending. */
    public function append(string $line, ?int $wait = null, bool $withdrawal = false): void
    {
        $lockName = $withdrawal ? '.withdrawals.lock' : '.snapshot.lock';
        // A second name first: its message says what to do. A link or something else is refused by both.
        PrivateFiles::oneName(StoragePath::entry($this->root, $lockName), $this->livePath());
        StoragePath::file($this->root, $this->filename);
        $lease = StoragePath::file($this->root, $lockName);

        if (!is_dir($this->root) && !@mkdir($this->root, 0700, true) && !is_dir($this->root)) {
            throw new \RuntimeException('The private newsletter erasure ledger is unavailable.');
        }
        // Withdrawals serialize with one another and repairs, never with a backup.
        $lock = LockFile::open($lease);

        if (false === $lock) {
            throw new \RuntimeException('The newsletter erasure ledger lease is unavailable.');
        }

        try {
            $deadline = microtime(true) + ($wait ?? $this->leaseWait);

            while (!flock($lock, \LOCK_EX|\LOCK_NB)) {
                if (microtime(true) >= $deadline) {
                    // A backup holds the lease while it copies the folder: nothing was erased, the operator retries (503 with Retry-After).
                    throw new Rejected(Rejection::StoreUnavailable, 60);
                }
                usleep(10000);
            }
            // Again, because the wait can take up to half a minute.
            $journal = StoragePath::file($this->root, $this->filename);
            PrivateFiles::oneName($journal);
            clearstatcache(true, $journal);

            if (is_file($journal) && (0 !== (fileperms($journal) & 077) || (function_exists('posix_geteuid') && fileowner($journal) !== posix_geteuid()))) {
                throw new \RuntimeException('A private regular newsletter erasure ledger is required.');
            }
            // Created private from the first byte: the umask is narrowed for the open and restored right after.
            $previous = umask(0077);
            $file = @fopen($journal, 'ab');
            umask($previous);

            if (false === $file) {
                throw new \RuntimeException('The newsletter erasure ledger could not be opened.');
            }

            try {
                if (\strlen($line) !== fwrite($file, $line) || !fflush($file) || (\function_exists('fsync') && !fsync($file))) {
                    throw new \RuntimeException('The newsletter erasure ledger could not be written.');
                }
                $this->syncDirectories();
            } finally {
                fclose($file);
            }
        } finally {
            flock($lock, \LOCK_UN);
            fclose($lock);
        }
    }

    /** @return list<string> */
    public function idsFrom(string $path): array
    {
        return array_keys($this->entries($path));
    }

    /** @return list<string> the ids that were erased as this and never as anything else */
    public function idsErasedAs(string $as, string $path): array
    {
        return array_keys($this->entries($path), [$as], true);
    }

    /** @return array<mixed> */
    public static function decode(string $line): array
    {
        try {
            $row = json_decode($line, true, 3, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new \RuntimeException('Invalid newsletter erasure ledger line.');
        }

        if (!is_array($row) || !is_string($row['id'] ?? null) || 1 !== preg_match(self::ID, $row['id']) || !str_ends_with($line, "\n")) {
            throw new \RuntimeException('Invalid newsletter erasure ledger entry.');
        }

        return $row;
    }

    /**
     * @param 128|256 $limit
     *
     * @return \Generator<int, string>
     */
    public function lines(string $path, int $limit = self::MAX_LINE): \Generator
    {
        yield from $this->read($path, $limit, self::MAX_BYTES);
    }

    /** @return \Generator<int, string> Separate withdrawal proofs are consumed one at a time, never accumulated as an id list. */
    public function withdrawalLines(): \Generator
    {
        yield from $this->read($this->livePath(), 256, null);
    }

    /**
     * @param 128|256 $limit
     *
     * @return \Generator<int, string>
     */
    private function read(string $path, int $limit, ?int $maxBytes): \Generator
    {
        clearstatcache(true, $path);
        PrivateFiles::oneName($path);
        $foreignOwner = is_file($path) && function_exists('posix_geteuid') && fileowner($path) !== posix_geteuid();
        $private = !is_link($path) && is_file($path) && 0 === (fileperms($path) & 077) && !$foreignOwner;

        if (!$private) {
            throw new \RuntimeException('A private regular newsletter erasure ledger is required.');
        }

        $file = @fopen($path, 'rb');

        if (false === $file) {
            throw new \RuntimeException('The newsletter erasure ledger could not be read.');
        }

        try {
            $stat = fstat($file);

            if (false === $stat || (null !== $maxBytes && $stat['size'] > $maxBytes)) {
                throw new \RuntimeException('The newsletter erasure ledger exceeds the replay limit.');
            }

            while (false !== ($line = fgets($file, $limit + 1))) {
                yield $line;
            }

            if (!feof($file) || ftell($file) !== $stat['size']) {
                throw new \RuntimeException('The erasure ledger could not be read in full.');
            }
        } finally {
            fclose($file);
        }
    }

    /** @return array<string, list<?string>> what each id was erased as, every answer once */
    private function entries(string $path): array
    {
        $ids = [];

        foreach ($this->lines($path) as $line) {
            $row = self::decode($line);
            $as = $row['as'] ?? null;
            $valid = ['id', 'at', ...(null === $as ? [] : ['as'])] === array_keys($row)
                && (null === $as || in_array($as, $this->kinds, true));

            if (!$valid) {
                throw new \RuntimeException('Invalid newsletter erasure ledger entry.');
            }

            if (!in_array($as, $ids[$row['id']] ?? [], true)) {
                $ids[$row['id']][] = $as;
            }
        }

        return $ids;
    }

    /** A synced file alone does not make a newly created journal or directory durable. */
    private function syncDirectories(): void
    {
        $directory = $this->root;

        while (true) {
            $stream = @fopen($directory, 'r');

            if (false === $stream) {
                throw new \RuntimeException('The erasure ledger directory is unavailable.');
            }

            try {
                if (!@fsync($stream)) {
                    throw new \RuntimeException('The erasure ledger directory could not be synced.');
                }
            } finally {
                fclose($stream);
            }
            $parent = dirname($directory);

            if ($parent === $directory) {
                return;
            }
            $directory = $parent;
        }
    }
}
