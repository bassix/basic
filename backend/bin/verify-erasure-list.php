<?php

declare(strict_types=1);

use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;

// Standalone list checks and locked exports run without Composer or the kernel.
spl_autoload_register(static function (string $class): void {
    $file = __DIR__ . '/../src/' . str_replace('\\', '/', substr($class, strlen('App\\'))) . '.php';

    if (str_starts_with($class, 'App\\') && is_file($file)) {
        require_once $file;
    }
});

function verifyErasureList(string $folder, string $list, bool $requireOutcome): void
{
    $file = $folder . '/' . $list . '.jsonl';

    if ('deletions' === $list) {
        $contacts = new FilesystemContactDeletionLedger($folder);

        if ($requireOutcome) {
            $contacts->entriesFrom($file);
        } else {
            $contacts->pendingFrom($file);
        }

        return;
    }

    if ('newsletter-withdrawals' === $list) {
        $newsletter = new FilesystemNewsletterErasureLedger($folder);

        foreach ($newsletter->withdrawalsFrom($file) as $record) {
            // Validate every line without collecting subscriber data.
        }

        return;
    }
    $ledger = match ($list) {
        'newsletter-erasures' => new FilesystemNewsletterErasureLedger($folder),
        'account-erasures'    => new FilesystemAccountErasureLedger($folder),
        default               => throw new RuntimeException('Unknown erasure list.'),
    };
    $ledger->idsFrom($file);
}
