<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Retention;

use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Shared\Infrastructure\Retention\FilesystemErasureLedger;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Shares the mail volume's snapshot lease; records contain an opaque account id, the time and whether the account was staff only. */
final readonly class FilesystemAccountErasureLedger implements AccountErasureLedger
{
    private const string STAFF = 'staff';

    private FilesystemErasureLedger $ledger;

    public function __construct(#[Autowire('%app.identity.ledger_dir%')] string $root)
    {
        $this->ledger = new FilesystemErasureLedger($root, 'account-erasures.jsonl', kinds: [self::STAFF]);
    }

    public function record(string $id, \DateTimeImmutable $at, ?int $wait = null, bool $staff = false): void
    {
        $this->ledger->record($id, $at, $wait, $staff ? self::STAFF : null);
    }

    public function idsFrom(string $path): array
    {
        return $this->ledger->idsFrom($path);
    }

    public function staffIdsFrom(string $path): array
    {
        return $this->ledger->idsErasedAs(self::STAFF, $path);
    }
}
