<?php

declare(strict_types=1);

use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;

// Would a restore accept this list of erasures (#2626)? Called by bin/backup.sh for the lists in its copy of the mail storage. The rules are the ones of the
// application, because the restore replays the lists with the same classes. No kernel, no environment, no vendor directory, as in backup-seal.php.
//   erasure-list-check.php <deletions|newsletter-erasures|newsletter-withdrawals|account-erasures>    the list on standard input
// It prints "whole", or "damaged: " and the reason. Everything else, also no output, means that nobody could look.
require_once __DIR__ . '/verify-erasure-list.php';
$list = $_SERVER['argv'][1] ?? '';

if (2 !== $_SERVER['argc'] || !in_array($list, ['deletions', 'newsletter-erasures', 'newsletter-withdrawals', 'account-erasures'], true)) {
    fwrite(STDERR, "Usage: erasure-list-check.php <deletions|newsletter-erasures|newsletter-withdrawals|account-erasures>, the list on standard input\n");

    exit(2);
}

// The withdrawal journal can outgrow the container's temporary filesystem.
// Drain even a damaged stream so a pipe writer can finish and read the verdict.
if ('newsletter-withdrawals' === $list) {
    $answer = 'whole';

    while (false !== ($line = fgets(STDIN, 257))) {
        if ('whole' === $answer) {
            try {
                FilesystemNewsletterErasureLedger::decodeWithdrawal($line);
            } catch (RuntimeException $error) {
                $answer = 'damaged: ' . $error->getMessage();
            }
        }
    }

    if (!feof(STDIN)) {
        exit(1);
    }
    echo $answer . "\n";

    exit(0);
}
umask(0077);
// Resolve only the system temporary root (for example /var on macOS) before creating our private copy.
// The ledger still refuses links anywhere in the resulting path.
$temporary = realpath(sys_get_temp_dir());

if (false === $temporary) {
    exit(1);
}
$folder = $temporary . '/erasure-list-' . bin2hex(random_bytes(8));

if (!mkdir($folder)) {
    exit(1);
}
$file = $folder . '/' . $list . '.jsonl';
register_shutdown_function(static function () use ($folder, $file): void {
    @unlink($file);
    @rmdir($folder);
});
$copied = static function () use ($file): bool {
    $copy = fopen($file, 'xb');

    if (false === $copy) {
        return false;
    }

    while (!feof(STDIN)) { // by hand: for an empty file stream_copy_to_stream() does not reach the end
        $part = fread(STDIN, 65536);

        if (false === $part || strlen($part) !== fwrite($copy, $part)) {
            return false;
        }
    }

    return fflush($copy) && fclose($copy);
};

if (!$copied()) {
    fwrite(STDERR, "erasure-list-check: the list cannot be read or not be copied\n");

    exit(1);
}

try {
    // A deletion without an outcome is no damage: the restored database knows how it ended (bin/restore.sh).
    verifyErasureList($folder, $list, false);
    echo "whole\n";
} catch (RuntimeException $error) {
    echo 'damaged: ' . $error->getMessage() . "\n";
}
