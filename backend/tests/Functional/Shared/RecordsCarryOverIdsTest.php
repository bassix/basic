<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\RecordMark;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\CarriedTables;
use App\Core\Shared\Infrastructure\Records\RecordFileWriter;
use App\Tests\Support\CarryOver;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/**
 * One id names one record (plan 31, R-31-118, R-31-129): the erasure log, comments, mails and the addresses of an older file hold an
 * id without saying whose it is. A file with one id for two records is refused (#2860), see `RecordIds`.
 */
final class RecordsCarryOverIdsTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    /**
     * Two records that share an id and are none of the same person. Whoever was staff and customer in one old account: the staff
     * account keeps id and mails. And the two mails of one registration, which is no second record.
     */
    private const array ALLOWED = [[IdKind::Staff, IdKind::OldAccount], [IdKind::OldAccount, IdKind::Staff], [IdKind::Registration, IdKind::Registration]];

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** @return iterable<string, array{IdKind, IdKind}> all against all, so both orders */
    public static function pairs(): iterable
    {
        foreach (IdKind::cases() as $first) {
            foreach (IdKind::cases() as $second) {
                yield $first->name . ', then ' . $second->name => [$first, $second];
            }
        }
    }

    /** Both records come from an old site of their own, each with a mail of its own under the id. */
    #[DataProvider('pairs')]
    public function testOneIdForTwoRecordsIsRefusedInWhateverOrderTheyCome(IdKind $first, IdKind $second): void
    {
        $id = Uuid::v7()->toRfc4122();
        $path = $this->write([...$this->brought($first, $id, 'first'), ...$this->brought($second, $id, 'second')]);
        $this->rebuild();

        if (\in_array([$first, $second], self::ALLOWED, true)) {
            $this->import($path, true);
            $this->import($path);
            self::assertSame([$id, $id], self::db()->fetchFirstColumn('SELECT account_owner_id FROM mail_intent'), 'Both mails are still where they were.');

            return;
        }
        // Somebody was erased under this id meanwhile. If that came first, both records would be gone and nothing left to refuse.
        self::getContainer()->get(FilesystemAccountErasureLedger::class)->record($id, new \DateTimeImmutable('2031-03-02 10:00:00'));
        // The same staff account or the same customer twice is the database's to refuse: nothing tells the two apart.
        $this->assertNothingIsWritten($first === $second && !$first->owner() instanceof IdKind ? 'import stopped' : 'One id names two records: ' . $id . ' is ', $path);
    }

    /**
     * What names somebody without being the record of them is compared as well. Here a company has the id.
     *
     * @param non-empty-string $table
     */
    #[TestWith(['reset_mail_record', 'admin'])]
    #[TestWith(['reset_mail_record', 'account'])]
    #[TestWith(['reset_mail_record', 'person'])]
    #[TestWith(['reset_mail_record', 'signup'])]
    #[TestWith(['reference:customer_mail', ''])]
    #[TestWith(['post_comment', 'customer'])]
    #[TestWith(['mail_intent', ''])]
    #[TestWith(['reference:absent', 'account'])]
    #[TestWith(['reference:absent', 'registration'])]
    public function testAMailOrACommentOfSomebodyElseIsRefusedToo(string $table, string $kind): void
    {
        $id = Uuid::v7()->toRfc4122();
        $this->empty();
        $named = [$table, match ($table) {
            'reset_mail_record'       => ['id' => Uuid::v7()->toRfc4122(), 'user_id' => $id, 'entry' => $kind],
            'reference:customer_mail' => ['id' => Uuid::v7()->toRfc4122(), 'account' => $id],
            'reference:absent'        => ['id' => $id, 'kind' => $kind],
            'post_comment'            => self::sample(self::db(), $table, ['account_id' => $id, 'author_kind' => $kind]),
            default                   => $this->mail($id),
        }];

        if (\in_array($table, ['post_comment', 'mail_intent'], true)) {
            $named[1] = $this->rowsOf((string) $this->export()->path)[$table][0];
        }
        $company = $this->brought(IdKind::Customer, $id, 'company');

        foreach ([[$named, ...$company], [...$company, $named]] as $rows) {
            $path = $this->write($rows);
            $this->rebuild();
            $this->assertNothingIsWritten('One id names two records: ' . $id . ' is ', $path);
        }
    }

    public function testAKindThatNobodyKnowsIsRefused(): void
    {
        foreach (['reset_mail_record' => ['user_id' => Uuid::v7()->toRfc4122(), 'entry' => 'later'], 'reference:absent' => ['kind' => 'later']] as $table => $row) {
            $path = $this->write([[$table, ['id' => Uuid::v7()->toRfc4122()] + $row]]);
            $this->rebuild();
            $this->assertNothingIsWritten('this release does not know', $path);
        }
    }

    /**
     * The kinds that may share an id mean the same person, and each pair comes from a real old site. The mails end at this person,
     * or at the account the person signs in with.
     *
     * @param list<IdKind> $kinds
     */
    #[TestWith(['active', false, [IdKind::Person, IdKind::OldAccount]], 'a customer of v3 becomes a person')]
    #[TestWith(['pending', false, [IdKind::Person, IdKind::CustomerAccount, IdKind::OldAccount]], 'an invited one gets an account too')]
    #[TestWith(['deactivated', true, [IdKind::CustomerAccount, IdKind::OldAccount]], 'a blocked one was a person of a company already')]
    public function testARecordOfTheSamePersonMayHaveTheId(string $status, bool $company, array $kinds): void
    {
        $this->empty();
        $id = self::staff('guest@example.org', $status, [Profile::Customer]);
        self::db()->executeStatement('UPDATE app_user SET registered_at = NULL');
        $person = $company ? self::customerSample('guest@example.org', customer: ['kind' => 'company', 'company_name' => 'Example Ltd'])['person'] : $id;
        $this->mail($id);
        $rows = $this->rowsOf($path = (string) $this->export()->path);
        self::assertSame($kinds, array_values(array_filter([
            \in_array($id, array_column($rows['customer_person'], 'id'), true) ? IdKind::Person : null,
            \in_array($id, array_column($rows['customer_account'] ?? [], 'id'), true) ? IdKind::CustomerAccount : null,
            \in_array($id, array_column($rows['reference:customer'], 'account'), true) ? IdKind::OldAccount : null,
        ])), 'The records that share the id in this file.');

        $this->rebuild();
        $this->import($path);
        self::assertSame([$person], self::db()->fetchFirstColumn('SELECT account_owner_id FROM mail_intent'));
    }

    /** In a file of v3.9 every customer comes with its person, so the second customer can have the id of the first person. */
    public function testAnOlderFileIsRefusedToo(): void
    {
        $second = Uuid::v7()->toRfc4122();
        $first = RecordReferences::customerIdOf($second);
        $row = static fn (string $id): array => ['customer', ['id' => $id, 'email' => $id . '@example.org', 'first_name' => null, 'last_name' => null, 'phone' => null, 'locale' => 'en', 'profile_source' => 'staff', 'shared_at' => null, 'verified_at' => null, 'trashed_at' => null, 'status' => 'active', 'revision' => 1, 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00']];

        foreach ([[$first, $second], [$second, $first]] as $order) {
            $path = $this->write(array_map($row, $order));
            $this->rebuild();
            $this->assertNothingIsWritten('One id names two records: ' . $first . ' is ', $path);
        }
    }

    private function assertNothingIsWritten(string $refusal, string $path): void
    {
        $stored = array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper);
        $before = $this->rows($stored);

        foreach ([true, false] as $dryRun) {
            $this->assertRefused($refusal, fn (): RecordReport => $this->import($path, $dryRun));
            self::assertSame($before, $this->rows($stored));
        }
    }

    /** @return list<array{string, array<string, bool|int|string|null>}> what the export of an old site with this one record writes, with its table */
    private function brought(IdKind $kind, string $id, string $name): array
    {
        $this->empty();
        $this->plant($kind, $id, $name . '@example.org');

        if (IdKind::Customer !== $kind) {
            // Mails go to persons and accounts, never to a customer.
            $this->mail($id);
        }
        $brought = [];

        foreach ($this->rowsOf((string) $this->export()->path) as $table => $rows) {
            // These synthetic v3.9 sites predate the register. Combining two counters or
            // two allocations of 10001 would reject the file before the id check.
            if (\in_array($table, ['reference:counter', 'reference:number', 'reference:correction'], true)) {
                continue;
            }

            foreach ($rows as $row) {
                $brought[] = [$table, $row];
            }
        }

        return $brought;
    }

    /** Without a default on purpose: a new kind has to say here how its record comes into a file. */
    private function plant(IdKind $kind, string $id, string $address): void
    {
        $db = self::db();
        match ($kind) {
            IdKind::Staff    => $db->update('app_user', ['id' => $id], ['id' => self::staff($address)]),
            IdKind::Customer => self::sample($db, 'customer', ['id' => $id, 'kind' => 'company', 'company_name' => 'Example Ltd', 'status' => 'active', 'main_person_id' => null, 'default_billing_address_id' => null, 'default_shipping_address_id' => null])
                + self::sample($db, 'customer_address', ['customer_id' => $id]),
            IdKind::Person          => self::customerSample($address, person: ['id' => $id]),
            IdKind::CustomerAccount => self::sample($db, 'customer_account', ['id' => $id, 'person_id' => self::customerSample($address)['person'], 'status' => 'active', 'deactivated_from' => null]),
            IdKind::OldAccount      => [self::customerSample($address), $db->update('app_user', ['id' => $id], ['id' => self::staff($address, profiles: [Profile::Customer])])],
            IdKind::Registration    => self::sample($db, 'customer_registration', ['id' => $id]),
        };
    }

    /** @return array<string, bool|int|string|null> */
    private function mail(string $owner): array
    {
        return self::sample(self::db(), 'mail_intent', ['account_owner_id' => $owner, 'status' => 'accepted', 'snapshot_path' => null, 'payload' => null]);
    }

    /** @param list<array{string, array<string, bool|int|string|null>}> $rows */
    private function write(array $rows): string
    {
        $path = $this->root . '/' . bin2hex(random_bytes(4)) . '.bxr';
        new Filesystem()->mkdir($this->root);
        $file = RecordFileWriter::create($path, self::getContainer()->get(FieldSealer::class), ['release' => '3.9.0']);
        $file->json(['marks' => array_map(static fn (RecordMark $mark): string => $mark->fingerprint, self::getContainer()->get(CarriedTables::class)->marks())]);

        foreach ($rows as [$table, $row]) {
            $file->json(['table' => $table, 'row' => $row]);
        }
        $file->finish(['end' => array_count_values(array_column($rows, 0))]);

        return $path;
    }
}
