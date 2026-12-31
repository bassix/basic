<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Infrastructure\Persistence\CarriedAddresses;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Infrastructure\Persistence\CarriedSubscribers;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Crypto\SodiumFieldSealer;
use App\Tests\Support\CarryOver;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Filesystem\Filesystem;

/**
 * A live site writes its file with v3.9.0 and reads it with v4.0.0, so the names of tables, columns, stores, logs and marks are fixed
 * from the first release on. The fixture is a real export with invented data and test keys: one row of every carried table, private
 * files, one missing file and an erasure log (Base64, because the repository takes no binary files).
 *
 * Red after a change of yours? The change breaks every file that a live site has already written. Keep the declaration as it was and
 * translate: a new column gets a value in `since`, a renamed or dropped one is mapped in `source` and `adapt`, and a row that became
 * several is translated by `earlier`. The fixture is never
 * written again once v3.9.0 is released.
 */
#[Group('critical')]
final class RecordsCarryOverFormatTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    private const string FIXTURE = __DIR__ . '/../../Fixtures/records-format-1.bxr.txt';

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public function testEarlierNewsletterBounceHoldKeepsItsStateWithoutAReleaseDecision(): void
    {
        $row = ['id' => 'newsletter', 'held' => true, 'held_at' => '2026-12-01 10:00:00', 'resumed_at' => null];
        $hold = $this->tables()['mail_newsletter_hold'];

        self::assertSame($row + ['release_since' => null, 'release_reason' => null], $hold->complete($row));
    }

    public function testAFileOfTheFirstFormatStillImports(): void
    {
        $this->useKeysOfTheFixture();
        $path = $this->root . '/first.bxr';
        new Filesystem()->dumpFile($path, (string) base64_decode((string) file_get_contents(self::FIXTURE), true));
        $rows = $this->rowsOf($path);
        $this->rebuild();
        $import = $this->importer()->import($path, false);

        $tables = $this->tables();
        $written = $this->rows(array_filter($tables, static fn (RecordTable $table): bool => !$table->helper));

        foreach ($rows as $name => $old) {
            self::assertArrayHasKey($name, $tables, 'A table of the first format is no longer declared.');

            foreach ($tables[$name]->helper ? [] : $old as $row) {
                foreach ($this->today($name, $row) as $table => $values) {
                    self::assertCount(1, array_filter($written[$table], static fn (array $new): bool => $values === array_replace($values, array_intersect_key($new, $values)) && [] === array_diff_key($values, $new)), $name . ' lost its row or a value of it: ' . $table . '.');
                }
            }
        }
        self::assertCount(34, array_filter(array_keys($rows), static fn (string $name): bool => !$tables[$name]->helper), 'the fixture is complete');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer WHERE default_billing_address_id IS NOT NULL'));
        self::assertSame([], self::db()->fetchFirstColumn('SELECT c.id FROM customer c LEFT JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id WHERE p.id IS NULL'), 'Every customer has its person.');
        self::assertEqualsCanonicalizing(array_column($written['customer'], 'id'), self::db()->fetchFirstColumn("SELECT owner_id FROM customer_number WHERE origin = 'record'"), 'Customers of an older file receive numbers.');
        self::assertSame([null], self::db()->fetchFirstColumn('SELECT DISTINCT job_function FROM customer_person'));
        self::assertCount(\count($rows['customer']), array_unique(array_column($written['customer'], 'id')));
        self::assertSame(['invited' => '2031-02-10 09:00:00'], array_map(static fn (mixed $at): string => substr((string) $at, 0, 19), self::db()->fetchAllKeyValue('SELECT status, invited_at FROM customer_account')));
        self::assertSame(1, $import->notes[CarriedAddresses::UNMATCHED]['count']);
        self::assertSame(['contact-attachments' => 1, 'mail' => 2], array_map(static fn (array $store): int => $store['written'], $import->files));
        self::assertCount(1, $import->missingFiles());
        self::assertFileExists($this->root . '/mail/newsletter-erasures.jsonl');
        self::assertSame([], $import->failedReplays);
    }

    /**
     * Where the values of a row of format 1 stand today. Nearly every row stays what it was. The customer of v3.9 was the person
     * too (plan 31, R-31-118): no value of that row may be missing in what it became.
     *
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, array<string, bool|int|string|null>> by table
     */
    private function today(string $name, array $row): array
    {
        $values = static fn (string ...$columns): array => array_intersect_key($row, array_flip($columns));

        return match ($name) {
            'customer' => [
                'customer'        => ['id' => RecordReferences::customerIdOf((string) $row['id']), 'kind' => 'person', 'source' => $row['profile_source']] + $values('trashed_at', 'status', 'revision', 'created_at', 'updated_at'),
                'customer_person' => ['customer_id' => RecordReferences::customerIdOf((string) $row['id'])] + $values('id', 'email', 'first_name', 'last_name', 'locale', 'profile_source', 'shared_at', 'verified_at', 'created_at', 'updated_at'),
            ] + (null === $row['phone'] ? [] : ['customer_contact' => ['person_id' => $row['id'], 'kind' => 'phone', 'value' => $row['phone'], 'source' => $row['profile_source']] + $values('shared_at', 'created_at', 'updated_at')]),
            'customer_address' => [$name => ['customer_id' => RecordReferences::customerIdOf((string) $row['customer_id'])] + $row],
            'customer_account' => [$name => ['person_id' => $row['customer_id']] + array_diff_key($row, ['customer_id' => true])],
            default            => [$name => $row],
        };
    }

    private function useKeysOfTheFixture(): void
    {
        $container = self::getContainer();
        $this->sealer = new SodiumFieldSealer(base64_encode(str_repeat('f', SODIUM_CRYPTO_SECRETBOX_KEYBYTES)), null, 'prod');
        $container->set(CarriedSubscribers::class, new CarriedSubscribers(
            self::db(),
            new NewsletterTokens('newsletter key of the record fixture', 'https://example.org', $container->get(Clock::class), 90),
            $container->get(NewsletterErasureLedger::class),
            $container->get(ReplayNewsletterErasures::class),
        ));
    }
}
