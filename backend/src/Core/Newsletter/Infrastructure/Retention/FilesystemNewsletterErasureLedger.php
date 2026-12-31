<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Retention;

use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Retention\FilesystemErasureLedger;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Newsletter adapter for the shared private, fsynced erasure journal. */
final readonly class FilesystemNewsletterErasureLedger implements NewsletterErasureLedger, Seeder
{
    public const string WITHDRAWALS = 'newsletter-withdrawals.jsonl';

    private FilesystemErasureLedger $ledger;
    private FilesystemErasureLedger $withdrawals;

    public function __construct(#[Autowire('%app.newsletter.ledger_dir%')] string $root, int $leaseWait = 30)
    {
        $this->withdrawals = new FilesystemErasureLedger($root, self::WITHDRAWALS, $leaseWait);
        $this->ledger = new FilesystemErasureLedger($root, 'newsletter-erasures.jsonl', $leaseWait);
    }

    public function seed(): void
    {
        // Restore needs both files even before the first unsubscribe.
        $this->ledger->append('');
        $this->withdrawals->append('', withdrawal: true);
    }

    public function livePath(): string
    {
        return $this->ledger->livePath();
    }

    public function withdrawalPath(): string
    {
        return $this->withdrawals->livePath();
    }

    public function record(string $subscriberId, \DateTimeImmutable $at): void
    {
        $this->ledger->record($subscriberId, $at);
    }

    public function idsFrom(string $path): array
    {
        $ids = [];

        foreach ($this->events($path) as $event) {
            if (\is_string($event)) {
                $ids[$event] = true;
            }
        }

        return array_keys($ids);
    }

    public function matchesLive(string $path): bool
    {
        $digest = hash_file('sha256', $path);

        return false !== $digest && $digest === hash_file('sha256', $this->livePath());
    }

    public function withdraw(ConsentRecord $record): void
    {
        $line = self::line($record);
        self::decodeWithdrawal($line);

        // Keep the entry point even on a site with no erasures. Older releases read only that file.
        if (null === StoragePath::kind($this->livePath())) {
            $this->ledger->append('', withdrawal: true);
        }
        $this->withdrawals->append($line, withdrawal: true);
    }

    public function withdrawalsFrom(string $path): iterable
    {
        foreach ($this->events($path) as $event) {
            if ($event instanceof ConsentRecord) {
                yield $event;
            }
        }
    }

    public static function decodeWithdrawal(string $line): ConsentRecord
    {
        return self::withdrawal(FilesystemErasureLedger::decode($line), $line);
    }

    /** @return \Generator<int, string|ConsentRecord> */
    private function events(string $path): \Generator
    {
        if ($path === $this->withdrawalPath()) {
            yield from $this->proofs();

            return;
        }

        foreach ($this->ledger->lines($path, 256) as $line) {
            $row = FilesystemErasureLedger::decode($line);

            if (['id', 'at'] === array_keys($row) && \strlen($line) <= 128) {
                yield $row['id'];
            } else {
                yield self::withdrawal($row, $line);
            }
        }
        // A separate erasure input must match the installed file. Always replay the installed proofs.
        $proofs = $this->withdrawalPath();

        if (null !== StoragePath::kind($proofs)) {
            yield from $this->proofs();
        }
    }

    /** @return \Generator<int, ConsentRecord> */
    private function proofs(): \Generator
    {
        foreach ($this->withdrawals->withdrawalLines() as $line) {
            yield self::decodeWithdrawal($line);
        }
    }

    private static function line(ConsentRecord $record): string
    {
        return json_encode([
            'id'        => $record->subscriberId,
            'at'        => $record->occurredAt->setTimezone(new \DateTimeZone('UTC'))->format(\DATE_ATOM),
            'withdrawn' => $record->id,
            'version'   => $record->textVersion,
            'locale'    => $record->locale,
        ], \JSON_THROW_ON_ERROR) . "\n";
    }

    /** @param array<mixed> $row */
    private static function withdrawal(array $row, string $line): ConsentRecord
    {
        if (['id', 'at', 'withdrawn', 'version', 'locale'] === array_keys($row)
            && \is_string($row['at']) && 1 === preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/D', $row['at'])
            && \is_string($row['withdrawn']) && 1 === preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $row['withdrawn'])
            && \is_string($row['version']) && 1 === preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $row['version'])
            && \is_string($row['locale']) && 1 === preg_match('/^[a-z]{2}(?:-[A-Z]{2})?$/D', $row['locale'])) {
            $at = \DateTimeImmutable::createFromFormat(\DATE_ATOM, $row['at']);

            if ($at instanceof \DateTimeImmutable) {
                $event = new ConsentRecord($row['withdrawn'], $row['id'], ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::WITHDRAWN, $row['version'], $row['locale'], ConsentRecord::SOURCE_FORM, $at);

                if (self::line($event) === $line) {
                    return $event;
                }
            }
        }

        throw new \RuntimeException('Invalid newsletter withdrawal evidence.');
    }
}
