<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\MailStorageBusy;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\StoragePath;
use Doctrine\DBAL\Connection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** The existing backup/erasure lease also protects admission through the local network call. */
final readonly class LockedMailSnapshotStore implements MailSnapshotStore
{
    public function __construct(private FilesystemMailSnapshotStore $store, private Connection $connection, #[Autowire('%app.mail_dir%')] private string $root, private int $leaseWait = 30)
    {
    }

    public function stage(MailIntent $intent, string $bytes, array $preview): array
    {
        return $this->locked(function () use ($intent, $bytes, $preview): array {
            // Read the current database row under the same file lease used by erasure. ORM's identity map can contain a
            // sending intent after its source was erased; no file may be created from that stale instance.
            $row = $this->connection->createQueryBuilder()->select('status', 'claimed_by', 'claimed_at', 'address')
                ->from('mail_intent')->where('id = :id')->setParameter('id', $intent->id)->fetchAssociative();

            if (false === $row || 'sending' !== $row['status'] || $row['claimed_by'] !== $intent->claimedBy() || $row['claimed_at'] !== $intent->claimedAt()?->format('Y-m-d H:i:s') || str_starts_with((string) $row['address'], 'anonymized:')) {
                throw new \RuntimeException('The mail snapshot can no longer be staged.');
            }

            return $this->store->stage($intent, $bytes, $preview);
        });
    }

    public function read(MailIntent $intent): string
    {
        return $this->store->read($intent);
    }

    public function useForDelivery(MailIntent $intent, callable $deliver, ?MailArchive $archive = null): mixed
    {
        if ($this->connection->isTransactionActive()) {
            throw new \LogicException('Mail delivery cannot hold a database transaction while waiting for the file lease.');
        }

        return $this->locked(function () use ($intent, $deliver, $archive): mixed {
            // Plain current-row reads, never a transaction or row lock: deletion takes DB -> file lease.
            // A callback DB write would invert that order. Erasure may commit cancellation concurrently, but its
            // durable file drain (and therefore successful completion) waits until this local call returns or throws.
            // This cannot recall an already-admitted operation whose remote outcome remains uncertain.
            $row = $this->connection->createQueryBuilder()->select('status', 'claimed_by', 'claimed_at', 'address', 'snapshot_path', 'snapshot_sha256', 'snapshot_size')
                ->from('mail_intent')->where('id = :id')->setParameter('id', $intent->id)->fetchAssociative();

            if (false === $row || str_starts_with((string) $row['address'], 'anonymized:') || null === $intent->snapshotSha256() || $row['snapshot_path'] !== $intent->snapshotPath() || $row['snapshot_sha256'] !== $intent->snapshotSha256() || (int) $row['snapshot_size'] !== $intent->snapshotSize()) {
                throw new \RuntimeException('The mail content is no longer available for delivery.');
            }

            if ($archive instanceof MailArchive) {
                $owner = $this->connection->createQueryBuilder()->select('status', 'claimed_by', 'claimed_at', 'append_attempts')
                    ->from('mail_archive')->where('id = :id')->setParameter('id', $archive->id)->fetchAssociative();

                if ('accepted' !== $row['status'] || $archive->intentId !== $intent->id || false === $owner || 'storing' !== $owner['status'] || $owner['claimed_by'] !== $archive->claimedBy() || $owner['claimed_at'] !== $archive->claimedAt()?->format('Y-m-d H:i:s') || (int) $owner['append_attempts'] !== $archive->appendAttempts()) {
                    throw new \RuntimeException('The Sent copy claim is no longer owned.');
                }
            } elseif ('sending' !== $row['status'] || $row['claimed_by'] !== $intent->claimedBy() || $row['claimed_at'] !== $intent->claimedAt()?->format('Y-m-d H:i:s')) {
                throw new \RuntimeException('The SMTP claim is no longer owned.');
            }

            return $deliver($this->store->read($intent));
        });
    }

    public function preview(MailIntent $intent): array
    {
        return $this->store->preview($intent);
    }

    public function delete(MailIntent $intent): void
    {
        $this->locked(function () use ($intent): void {
            $this->store->delete($intent);
        });
    }

    public function deletePath(string $relativePath): void
    {
        $this->locked(function () use ($relativePath): void {
            $this->store->deletePath($relativePath);
        });
    }

    /** @template T
     * @param callable(): T $work
     *
     * @return T
     *
     * @throws MailStorageBusy before $work was called
     */
    private function locked(callable $work): mixed
    {
        $path = StoragePath::file($this->root, '.snapshot.lock');

        if (!is_dir($this->root) && !@mkdir($this->root, 0700, true) && !is_dir($this->root)) {
            throw new \RuntimeException('Private mail storage is unavailable.');
        }
        $lock = LockFile::open($path);

        if (false === $lock) {
            throw new \RuntimeException('The mail snapshot lease is unavailable.');
        }

        try {
            @chmod($path, 0600);
            $deadline = microtime(true) + $this->leaseWait;

            while (!flock($lock, LOCK_EX|LOCK_NB)) {
                if (microtime(true) >= $deadline) {
                    throw new MailStorageBusy('The mail snapshot lease timed out.');
                }
                usleep(10000);
            }

            return $work();
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }
}
