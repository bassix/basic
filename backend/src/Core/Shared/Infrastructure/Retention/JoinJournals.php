<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Retention;

use App\Core\Shared\Application\Recovery\DeletionOutcomes;
use App\Core\Shared\Application\Recovery\JournalReplay;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;

/**
 * Keep the site's exact prefix for older backups. Compare whole records, including staff scope and contact outcomes.
 *
 * @phpstan-type Proof array{int, string, array<string,string>}
 */
final readonly class JoinJournals
{
    private const int LIMIT = 67108864;

    public function __construct(private DeletionOutcomes $contacts)
    {
    }

    /**
     * @param list<string>           $parts
     * @param callable(string): void $report
     *
     * @return Proof
     */
    public function publish(string $root, string $name, array $parts, JournalReplay $journal, callable $report): array
    {
        $report('Joining ' . $name);
        $target = StoragePath::file($root, $name);
        $sources = $parts;

        if (null !== StoragePath::kind($target)) {
            array_unshift($sources, $name);
        }

        // A killed run can leave this working copy. It was never the only copy of any input.
        $work = StoragePath::file($root, '.joining-' . $name);
        PrivateFiles::inspectFile($work, closed: true);

        if (is_file($work) && !PrivateFiles::remove($work)) {
            throw new \RuntimeException();
        }

        try {
            $seen = $hashes = [];
            $sourcePending = $sourceResolved = $copyPending = $copyKnown = [];
            $joined = '';

            foreach ($sources as $source) {
                $report('Reading ' . $source);
                $path = StoragePath::file($root, $source);
                $bytes = $this->read($path);
                $originalLength = strlen($bytes);

                if ($source !== $name) {
                    $hashes[$source] = hash('sha256', $bytes);
                }

                if ('' === $bytes) {
                    $report('Warning: ' . $source . ' is empty. Check any erasures known to the source owner.');
                }

                if ('' !== $bytes && !str_ends_with($bytes, "\n")) {
                    $report(sprintf('Missing line ending in %s at line %d. Checking the record.', $source, substr_count($bytes, "\n") + 1));
                    $last = substr($bytes, (int) strrpos("\n" . $bytes, "\n"));
                    $bytes = json_validate($last, 3) ? $bytes . "\n" : $this->continued($root, $sources, $bytes);
                    PrivateFiles::append($work, $bytes);
                    $journal->validate($work);

                    if (!PrivateFiles::remove($work)) {
                        throw new \RuntimeException();
                    }
                } else {
                    try {
                        $journal->validate($path);
                    } catch (\RuntimeException $error) {
                        $this->locateDamage($source, $bytes, $report);

                        throw $error;
                    }
                }
                $offset = 0;

                while (false !== ($end = strpos($bytes, "\n", $offset))) {
                    $line = substr($bytes, $offset, $end + 1 - $offset);

                    // Track provenance before deduplication. A continuation borrowed from the site
                    // can repair a torn record but cannot supply evidence of a source outcome.
                    if ('deletions.jsonl' === $name && $source !== $name && $offset < $originalLength) {
                        /** @var array{op: string, state: string} $record Already validated by the contact ledger. */
                        $record = json_decode($line, true, 3, JSON_THROW_ON_ERROR);
                        $op = $record['op'];

                        if (str_contains($source, '.archive.deletions.jsonl')) {
                            // Only the terminating newline may be missing from the archive.
                            if ($end <= $originalLength) {
                                $copyKnown[$op] = true;
                            }
                        } elseif (str_starts_with($source, '.deletions.jsonl-')) {
                            if ('pending' === $record['state']) {
                                $copyPending[$op] = $source;
                            } elseif ($end <= $originalLength) {
                                $copyKnown[$op] = true;
                            }
                        } elseif ('pending' === $record['state']) {
                            $sourcePending[$op] = $source;
                        } elseif ($end <= $originalLength) {
                            $sourceResolved[$op] = true;
                        }
                    }
                    $offset = $end + 1;

                    if ($source === $name || !isset($seen[$line])) {
                        $joined .= $line;

                        if (strlen($joined) > self::LIMIT) {
                            $report($name . ' exceeds the replay limit.');

                            throw new \RuntimeException();
                        }
                        $seen[$line] = true;
                    }
                }
            }
            unset($seen, $bytes);
            $report('Validating the union of ' . $name);
            PrivateFiles::append($work, $joined);

            // Only the archive shares the imported database. An installation part can be a copy
            // of that archive or of a source export. Legacy markers have no proof of archive origin.
            if ('deletions.jsonl' === $name) {
                $report('Resolving open deletions.jsonl operations.');
                $required = $sourcePending + array_diff_key($copyPending, $copyKnown);
                $missing = array_diff_key($required, $sourceResolved);

                if ([] !== $missing) {
                    $report('Reconcile contact deletions on the original source and stage a fresh live export for ' . reset($missing));

                    throw new \RuntimeException();
                }
                $extra = '';

                foreach ($this->contacts->outcomes($work) as $op => $committed) {
                    $extra .= json_encode(['op' => $op, 'state' => $committed ? 'committed' : 'aborted'], JSON_THROW_ON_ERROR) . "\n";
                }

                if ('' !== $extra) {
                    PrivateFiles::append($work, $extra);
                    $joined .= $extra;
                }
            }
            $journal->validate($work);

            if ($joined !== $this->read($work) || !rename($work, $target)) {
                throw new \RuntimeException();
            }

            return [strlen($joined), hash('sha256', $joined), $hashes];
        } finally {
            PrivateFiles::remove($work);
        }
    }

    /**
     * Replay can append its own records. The prefix it was given and every staged input must still be there.
     *
     * @param Proof                  $proof
     * @param callable(string): void $report
     */
    public function verify(string $root, string $name, array $proof, JournalReplay $journal, callable $report): void
    {
        [$length, $hash, $hashes] = $proof;

        foreach ($hashes as $part => $expected) {
            $report('Checking ' . $part);

            if ($expected !== hash('sha256', $this->read(StoragePath::file($root, $part)))) {
                throw new \RuntimeException();
            }
        }
        $report('Checking ' . $name);
        $path = StoragePath::file($root, $name);

        if ($hash !== hash('sha256', substr($this->read($path), 0, $length))) {
            throw new \RuntimeException();
        }
        $journal->validate($path);

        if ('deletions.jsonl' === $name && [] !== $this->contacts->outcomes($path)) {
            throw new \RuntimeException();
        }
    }

    /** @param array<string,string> $saved Original staged names mapped to their journal. */
    public function verifySaved(string $folder, array $saved): void
    {
        $receipt = json_decode($this->read(StoragePath::file($folder, 'source-resolution.json')), true, 6, JSON_THROW_ON_ERROR);

        foreach ($saved as $part => $name) {
            $bytes = $this->read(StoragePath::file($folder, 'saved' . $part));

            if (hash('sha256', $bytes) !== ($receipt['inputs'][$name][2][$part] ?? null)) {
                throw new \RuntimeException();
            }
        }
    }

    /**
     * Only a byte-for-byte prefix of another input proves that the torn copy adds nothing.
     *
     * @param list<string> $sources
     */
    private function continued(string $root, array $sources, string $prefix): string
    {
        foreach ($sources as $source) {
            $other = $this->read(StoragePath::file($root, $source));

            if (str_starts_with($other, $prefix) && str_ends_with($other, "\n")) {
                return $other;
            }
        }

        throw new \RuntimeException();
    }

    /**
     * A later append can turn a cut at the end into a broken line in the middle.
     *
     * @param callable(string): void $report
     */
    private function locateDamage(string $source, string $bytes, callable $report): void
    {
        $offset = 0;
        $line = 1;

        while (false !== ($end = strpos($bytes, "\n", $offset))) {
            if (!json_validate(substr($bytes, $offset, $end - $offset), 3)) {
                $report(sprintf('Damaged record in %s at line %d. Repair the list before retrying.', $source, $line));

                return;
            }
            $offset = $end + 1;
            ++$line;
        }
    }

    private function read(string $path): string
    {
        PrivateFiles::inspectFile($path, closed: true);
        $stream = PrivateFiles::open($path);

        try {
            $size = fstat($stream);

            if (false === $size || $size['size'] > self::LIMIT) {
                throw new \RuntimeException();
            }
            $bytes = stream_get_contents($stream, self::LIMIT + 1);

            if (false === $bytes || strlen($bytes) !== $size['size']) {
                throw new \RuntimeException();
            }

            return $bytes;
        } finally {
            fclose($stream);
        }
    }
}
