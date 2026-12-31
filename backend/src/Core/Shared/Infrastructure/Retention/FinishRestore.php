<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Retention;

use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Recovery\DrainErasures;
use App\Core\Shared\Application\Recovery\JournalReplay;
use App\Core\Shared\Application\Recovery\RecoverRestore;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use App\Core\Shared\Infrastructure\Records\SnapshotLease;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

final readonly class FinishRestore implements RecoverRestore
{
    private const string CLEANUP = '.restore-deletions-cleanup';

    /** @param array<string, JournalReplay> $journals */
    public function __construct(
        private SnapshotLease $lease,
        private JoinJournals $join,
        private DrainErasures $mail,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private array $journals,
    ) {
    }

    public function recover(callable $report, array $reconciled = []): void
    {
        $report('Taking the recovery lock in the mail storage.');
        $root = dirname($this->lease->path());
        PrivateFiles::inspectFolder($root);

        if (!is_dir($root)) {
            throw new \RuntimeException();
        }
        // Replays append through normal writers which take the snapshot lease themselves.
        // This second lock covers the gaps and has no expiry while the process lives.
        $path = StoragePath::file($root, '.restore.lock');

        // As in LockFile, reopen a new file before flock on Docker Desktop mounts.
        foreach ([$path, $this->lease->path()] as $file) {
            if (null === StoragePath::kind($file)) {
                fclose(PrivateFiles::lock($file));
            }
        }
        $lock = PrivateFiles::lock($path);

        try {
            if (!flock($lock, LOCK_EX|LOCK_NB)) {
                $report('Another operator is recovering the erasure lists.');

                throw new \RuntimeException();
            }
            $this->run($root, $report, $reconciled);
        } finally {
            fclose($lock);
        }
    }

    /**
     * @param callable(string): void $report
     * @param list<string>           $reconciled
     */
    private function run(string $root, callable $report, array $reconciled): void
    {
        $report('Taking admission and the mail snapshot lease.');
        $admission = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);

        // A killed run can leave a database lease until its expiry.
        if (!$admission->acquire(true)) {
            throw new \RuntimeException();
        }

        try {
            [$staged, $published] = $this->lease->within(function () use ($root, $report): array {
                $this->restage($root, $report);
                $staged = $this->staged($root, $report);
                $published = [];

                if ([] === $staged) {
                    $report('No staged list found. No comparison for ' . implode(', ', array_keys($this->journals)));

                    return [[], []];
                }

                foreach ($this->journals as $name => $journal) {
                    $report('Inspecting ' . $name);
                    $parts = array_keys($staged, $name, true);
                    $exists = null !== StoragePath::kind(StoragePath::entry($root, $name));

                    if (!$exists) {
                        $report('Warning: ' . $name . ' has no site list for comparison.');
                    }

                    // Even a .live copy can predate the final source check in restore.sh.
                    $report('Warning: ' . $name . ' was not compared with the current source by this command. Later erasures may be missing.');

                    if ($exists || [] !== $parts) {
                        $published[$name] = $this->join->publish($root, $name, $parts, $journal, $report);
                    }
                }
                $this->sync($root);

                return [$staged, $published];
            });
        } finally {
            $admission->release();
        }

        if ([] === $staged) {
            return;
        }

        foreach (array_keys($published) as $name) {
            $report('Replaying ' . $name);
            ($this->journals[$name])(StoragePath::file($root, $name));
        }
        $report('Draining private mail erasures.');
        $this->mail->drainAll();

        $report('Checking the lists again before moving the staged files.');
        $this->lease->within(function () use ($root, $report, $staged, $published, $reconciled): void {
            if ($staged !== $this->staged($root, $report)) {
                throw new \RuntimeException();
            }

            foreach ($published as $name => $proof) {
                $this->join->verify($root, $name, $proof, $this->journals[$name], $report);
            }
            $required = array_keys($this->journals);
            $missing = array_diff($required, $reconciled);

            foreach ($missing as $name) {
                $report('Source resolution required for ' . $name . '. Check the stopped source and stage missing erasures before confirming with --reconciled=' . $name);
            }

            if ([] !== $missing || count($reconciled) !== count($required)) {
                $report('Backup remains blocked. Confirm each journal exactly once.');

                throw new \RuntimeException();
            }
            // Prefix saved names because restore excludes .restore-deletions-* even in subfolders.
            // The folder itself blocks backup until one rename commits the entire batch.
            $folder = StoragePath::folder($root, self::CLEANUP);

            if (!mkdir($folder, 0700)) {
                throw new \RuntimeException();
            }

            // Persist the operator decision before even the first marker can leave the backup check.
            PrivateFiles::append(StoragePath::file($folder, 'source-resolution.json'), json_encode([
                'at'                          => gmdate(DATE_ATOM),
                'operatorConfirmedReconciled' => $required,
                'inputs'                      => $published,
            ], JSON_THROW_ON_ERROR) . "\n");
            $this->sync($folder);
            $this->sync($root);

            foreach (array_keys($staged) as $part) {
                if (!rename(StoragePath::file($root, $part), StoragePath::file($folder, 'saved' . $part))) {
                    throw new \RuntimeException();
                }
                $report('Saved ' . $part);
            }
            $this->sync($folder);
            $this->sync($root);
            $archive = StoragePath::folder($root, '.replayed-' . bin2hex(random_bytes(8)));

            if (null !== StoragePath::kind($archive) || !rename($folder, $archive)) {
                throw new \RuntimeException();
            }
            $this->sync($root);
        });
        $report('Available erasures replayed. Operator confirmations saved with the staged files.');
    }

    /** @param callable(string): void $report */
    private function restage(string $root, callable $report): void
    {
        $folder = StoragePath::folder($root, self::CLEANUP);

        if (!is_dir($folder)) {
            return;
        }
        $report('Restoring staged files from interrupted cleanup.');
        PrivateFiles::inspectFolder($folder, closed: true);
        $receipt = StoragePath::file($folder, 'source-resolution.json');
        PrivateFiles::inspectFile($receipt, closed: true);
        $saved = $this->staged($folder, $report, true);

        // A kill during receipt creation cannot have moved any inputs yet.
        if ([] !== $saved) {
            $this->join->verifySaved($folder, $saved);

            foreach (array_keys($saved) as $part) {
                $target = StoragePath::file($root, $part);

                if (null !== StoragePath::kind($target) || !rename(StoragePath::file($folder, 'saved' . $part), $target)) {
                    throw new \RuntimeException();
                }
            }
            $this->sync($root);
            $this->sync($folder);
        }

        if ((is_file($receipt) && !PrivateFiles::remove($receipt)) || !rmdir($folder)) {
            throw new \RuntimeException();
        }
        $this->sync($root);
    }

    /**
     * Old restores staged only contacts. Move ordinary part files first so the backup barrier stays until the end.
     *
     * @param callable(string): void $report
     *
     * @return array<string,string>
     */
    private function staged(string $root, callable $report, bool $saved = false): array
    {
        $names = scandir(StoragePath::folder($root));

        if (false === $names) {
            throw new \RuntimeException();
        }
        $parts = $markers = [];

        foreach ($names as $name) {
            if ($saved) {
                if (in_array($name, ['.', '..', 'source-resolution.json'], true)) {
                    continue;
                }

                if (!str_starts_with($name, 'saved')) {
                    throw new \RuntimeException();
                }
                $name = substr($name, 5);
            }

            if (1 === preg_match('/^\.(deletions|newsletter-erasures|account-erasures)\.jsonl-[a-f0-9]{16}$/D', $name, $match)) {
                $parts[$name] = $match[1] . '.jsonl';
            } elseif (str_starts_with($name, '.restore-deletions-')) {
                if (1 !== preg_match('/^\.restore-deletions-[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)?(?:\.(?:live|archive)\.(deletions|newsletter-erasures|account-erasures))?\.jsonl(?:-[a-f0-9]{16})?$/D', $name, $match)) {
                    $report('Unrecognized .restore-deletions- file in the mail storage.');

                    throw new \RuntimeException();
                }
                $markers[$name] = ($match[1] ?? 'deletions') . '.jsonl';
            } elseif ($saved) {
                throw new \RuntimeException();
            }
        }

        return $parts + $markers;
    }

    private function sync(string $root): void
    {
        $stream = fopen(StoragePath::folder($root), 'r');

        if (false === $stream || !fsync($stream)) {
            throw new \RuntimeException();
        }
        fclose($stream);
    }
}
