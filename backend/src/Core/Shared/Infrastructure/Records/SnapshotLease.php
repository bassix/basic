<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** The lease of the mail volume that a backup and every erasure take (`bin/lib/mail-lock.sh`): rows and private files belong together while it is held. */
final readonly class SnapshotLease
{
    public function __construct(#[Autowire('%app.mail_dir%')] private string $root, private int $wait = 30)
    {
    }

    public function path(): string
    {
        try {
            return StoragePath::entry($this->root, '.snapshot.lock');
        } catch (\RuntimeException) {
            throw PrivateFiles::unavailable($this->root);
        }
    }

    /**
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T
     */
    public function within(callable $work): mixed
    {
        $lock = PrivateFiles::lock($this->path());

        try {
            $deadline = microtime(true) + $this->wait;

            while (!flock($lock, \LOCK_EX|\LOCK_NB)) {
                if (microtime(true) >= $deadline) {
                    throw new RecordsRefused('A backup or a worker holds the mail storage. Stop the worker and try again.');
                }
                usleep(10000);
            }

            return $work();
        } finally {
            flock($lock, \LOCK_UN);
            fclose($lock);
        }
    }
}
