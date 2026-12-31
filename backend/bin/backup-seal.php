<?php

declare(strict_types=1);

use App\Core\Shared\Infrastructure\Backup\ArchivedFiles;
use App\Core\Shared\Infrastructure\Backup\SealedArchive;

// The encryption of the backup copies (#2626), called by bin/backup-copy.sh and bin/deploy-host.sh. Needs PHP with sodium, "seal" also zlib, and nothing
// else: no kernel, no environment, no vendor directory, so an operator can open a copy where only this checkout exists. The private key comes
// from standard input, never from an argument. Results for the calling script go to standard error as "backup-seal: <key>=<value>".
//   keygen                            a new private key on standard output
//   public-key                        its public key; the private one on standard input
//   seal <public key> <archive>       the sealed copy on standard output, then one line about exactly these bytes, all of it known from the archive:
//                                     sealed=<bytes> <sha256> <sha256 of the last MiB> <sha256 of the archive> <verified | damaged and the lists of erasures
//                                     that a restore refuses>
//   checksum <archive>                the SHA-256 of the archive as it lies there now, on standard output
//   open                              the archive on standard output; first line of standard input the private key, then the copy
require_once __DIR__ . '/../src/Core/Shared/Infrastructure/Backup/SealedArchive.php';

$arguments = array_slice($_SERVER['argv'] ?? [], 1);
$privateKey = static fn (): string => rtrim((string) fgets(STDIN), "\r\n");

/** @param resource|null $file With no file, feed the checker through its input pipe. */
$check = static function (string $list, $file = null): array {
    $process = proc_open([PHP_BINARY, __DIR__ . '/erasure-list-check.php', $list], [$file ?? ['pipe', 'r'], ['pipe', 'w']], $pipes);

    if (!is_resource($process)) {
        throw new RuntimeException("nobody could judge the list mail/{$list}.jsonl in the archive");
    }

    return [$process, $pipes];
};

$isWhole = static function (string $list, $process, array $pipes): bool {
    if (isset($pipes[0])) {
        fclose($pipes[0]);
    }
    $answer = (string) stream_get_contents($pipes[1]);
    fclose($pipes[1]);

    if (0 !== proc_close($process) || ("whole\n" !== $answer && !str_starts_with($answer, 'damaged: '))) {
        throw new RuntimeException("nobody could judge the list mail/{$list}.jsonl in the archive");
    }

    return "whole\n" === $answer;
};

try {
    if (['keygen'] === $arguments) {
        echo SealedArchive::createPrivateKey() . "\n";
    } elseif (['public-key'] === $arguments) {
        echo SealedArchive::publicKeyOf($privateKey()) . "\n";
    } elseif (3 === count($arguments) && 'seal' === $arguments[0]) {
        $archive = is_file($arguments[2]) ? fopen($arguments[2], 'r') : false;

        if (false === $archive) {
            throw new RuntimeException('the archive cannot be read');
        }
        // bin/backup.sh writes "<sha256>  <name>" beside every archive. One that is damaged here must not become the newest copy elsewhere.
        $note = @file_get_contents($arguments[2] . '.sha256');

        if (false === $note || 1 !== preg_match('/^([0-9a-f]{64}) {2}/', $note, $noted)) {
            throw new RuntimeException('the archive has no checksum file that can be read; make a new backup');
        }

        if (hash_file('sha256', $arguments[2]) !== $noted[1]) {
            throw new RuntimeException('the archive differs from its checksum file; make a new backup');
        }

        // The lists come out of the bytes that are encrypted here, and nobody else is asked: a word beside the archive can be missing. A copy with a damaged list
        // is made all the same, and its check fails.
        $lists = ['mail/deletions.jsonl' => 'deletions', 'mail/newsletter-erasures.jsonl' => 'newsletter-erasures', 'mail/newsletter-withdrawals.jsonl' => 'newsletter-withdrawals', 'mail/account-erasures.jsonl' => 'account-erasures'];

        require_once __DIR__ . '/../src/Core/Shared/Infrastructure/Backup/ArchivedFiles.php';
        $journal = 'mail/newsletter-withdrawals.jsonl';
        $checker = null;
        $stream = static function () use (&$checker, $check, $lists, $journal) {
            $checker = $check($lists[$journal]);

            return $checker[1][0];
        };
        $files = new ArchivedFiles(['db/recovery.json', ...array_keys($lists)], [$journal => $stream]);
        // Keep this file parseable on PHP 8.0 for key generation and opening copies.
        $inspect = static function (string $chunk) use ($files): void {
            $files->add($chunk);
        };
        $damaged = [];

        try {
            $sealed = SealedArchive::seal($archive, STDOUT, $arguments[1], basename($arguments[2]), $noted[1], $inspect);
            $entries = $files->finish();
        } finally {
            // Always close stdin and reap the checker, even on an incomplete archive.
            if (null !== $checker && !$isWhole($lists[$journal], ...$checker)) {
                $damaged[] = $journal;
            }
        }

        // A fresh database also produces a complete dump. The small entry checked against the manifest by backup.sh
        // distinguishes it from a seeded backup without staging the entire inventory.
        $recovery = isset($entries['db/recovery.json']) ? json_decode((string) stream_get_contents($entries['db/recovery.json']), true) : null;
        unset($entries['db/recovery.json']);

        if (!is_array($recovery) || !is_int($recovery['schema_version'] ?? null) || $recovery['schema_version'] < 1
            || !is_string($recovery['doctrine_migration'] ?? null) || '' === trim($recovery['doctrine_migration'])) {
            throw new RuntimeException('installation snapshot or missing migration metadata. Only a trial restore proves recovery for an older archive. After migration and seeding run bin/backup.sh --container && bin/backup-copy.sh copy');
        }

        if (true !== ($recovery['installation_ready'] ?? null) || true !== ($recovery['schema_checked'] ?? null)) {
            throw new RuntimeException('installation snapshot or older archive without verified schema and base data. Only a trial restore proves recovery for an older archive. After migration and seeding run bin/backup.sh --container && bin/backup-copy.sh copy');
        }

        foreach ($entries as $name => $file) {
            if (!$isWhole($lists[$name], ...$check($lists[$name], $file))) {
                $damaged[] = $name;
            }
        }
        fwrite(STDERR, 'backup-seal: sealed=' . implode(' ', [...$sealed, $noted[1], [] === $damaged ? 'verified' : 'damaged', ...$damaged]) . "\n");
    } elseif (2 === count($arguments) && 'checksum' === $arguments[0]) {
        $checksum = is_file($arguments[1]) ? hash_file('sha256', $arguments[1]) : false;

        if (false === $checksum) {
            throw new RuntimeException('the archive cannot be read');
        }
        echo $checksum . "\n";
    } elseif (['open'] === $arguments) {
        [$name, $checksum] = SealedArchive::open(STDIN, STDOUT, $privateKey());
        fwrite(STDERR, "backup-seal: name={$name}\nbackup-seal: sha256={$checksum}\n");
    } else {
        fwrite(STDERR, "Usage: backup-seal.php keygen | public-key | seal <public key> <archive> | checksum <archive> | open\n");

        exit(2);
    }
} catch (RuntimeException|SodiumException $error) {
    fwrite(STDERR, 'backup-seal: ' . ($error instanceof SodiumException ? 'encryption failed' : $error->getMessage()) . "\n");

    exit(1);
}
