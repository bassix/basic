<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Identity\Application\CustomerWrite;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Infrastructure\Records\CarriedTables;
use App\Tests\Support\AllTables;
use App\Tests\Support\CarryOver;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Finder\Finder;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * An old customer account becomes a customer in the move, or goes to one who was there already (#2511; plan 31, R-31-60,
 * AK-31-27). Whatever the move wrote about it, a deletion reaches it: one that happened after the export and comes with the
 * erasure log, and one on the new installation. The search goes over every column of every table and every private file.
 * The table in docs/records-carry-over.md, "Erased stays erased", says the same in words.
 */
#[Group('critical')]
final class RecordsCarryOverErasureTest extends KernelTestCase
{
    use AllTables;
    use CarryOver;
    use StaffAccounts;

    /** In every personal text that is planted; no other row holds it. */
    private const string CANARY = 'movecanary';

    private const string ADDRESS = self::CANARY . '@example.org';

    /** The mails of the old account went there before the person changed the address. */
    private const string FORMER = 'former-' . self::ADDRESS;

    /** Tables of the record file without a customer in them, and why a deletion of the customer does not ask them. */
    private const array NO_CUSTOMER = [
        'app_user'                      => 'staff; an old customer account becomes a customer',
        'mail_event'                    => 'state and time of a mail, no person',
        'mail_archive'                  => 'state and time of the copy of a mail, no person',
        'mail_bounce_cursor'            => 'how far the mailbox was read',
        'mail_account'                  => 'the mailbox of the site',
        'settings'                      => 'the site',
        'operators'                     => 'the operator of the site',
        'legal_revision'                => 'texts of the site, by staff',
        'module_state'                  => 'the site',
        'module_settings'               => 'the site',
        'insights_daily'                => 'numbers without persons',
        'contact_request'               => 'an enquiry has no link to an account; it has its own deletion and its own log',
        'contact_reply'                 => 'goes with its enquiry',
        'contact_activity'              => 'goes with its enquiry',
        'contact_attachment'            => 'goes with its enquiry',
        'contact_deletion'              => 'the log of deleted enquiries',
        'contact_import_cursor'         => 'how far the mailbox was read',
        'newsletter_subscriber'         => 'a subscription has no link to an account; it has its own deletion and its own log',
        'newsletter_consent'            => 'goes with its subscriber',
        'newsletter_list'               => 'the site',
        'newsletter_list_member'        => 'goes with its subscriber',
        'newsletter_segment'            => 'the site',
        'newsletter_campaign'           => 'the site, by staff',
        'newsletter_campaign_recipient' => 'goes with its subscriber',
        'newsletter_erasure'            => 'the log of deleted subscribers',
        'mail_newsletter_hold'          => 'the site',
    ];

    /** Columns with the name of an owner that never hold a customer or an account. */
    private const array NO_OWNER = ['mail_archive.account_id', 'mail_intent.transport_account_id', 'managed_page.owner_id'];

    /** @var array<string, string> the ids of the person on the old site */
    private array $ids = [];

    /** The company of the person: it stays, so nobody searches for its id. */
    private ?string $company = null;

    /** @return iterable<string, array{'company'|'person'|null, 'account'|'customer'|'line'|null}> of which kind of customer somebody with the address was a person already, and who was deleted on the old site after the export, `line` when the log names the customer alone; null: deleted on the new one */
    public static function deletions(): iterable
    {
        yield 'a new customer, deleted after the export' => [null, 'account'];

        yield 'a new customer, deleted after the move' => [null, null];

        yield 'one who was a customer already, the old account deleted after the export' => ['person', 'account'];

        yield 'one who was a customer already, the customer deleted after the export' => ['person', 'customer'];

        yield 'one who was a customer already, deleted after the move' => ['person', null];

        yield 'a person of a company, the old account deleted after the export' => ['company', 'account'];

        yield 'a person of a company, the person deleted after the export' => ['company', 'customer'];

        yield 'a person of a company, deleted after the move' => ['company', null];

        yield 'one who was a customer already, the log names only the customer' => ['person', 'line'];

        yield 'a person of a company, the log names only the company' => ['company', 'line'];
    }

    /**
     * @param 'company'|'person'|null          $kind
     * @param 'account'|'customer'|'line'|null $deleted
     */
    #[DataProvider('deletions')]
    public function testADeletionReachesEverythingTheMoveBroughtOfAnOldAccount(?string $kind, ?string $deleted): void
    {
        $this->empty();
        $this->plant($kind);
        // What belongs to a company names it, and stays with it.
        $this->assertEveryPlaceIsKnown($this->found(...null === $this->company ? [] : [$this->company]));
        $path = (string) $this->export()->path;

        if ('account' === $deleted) {
            $admin = self::staff('operator@example.org');
            $write = static fn (): CustomerWrite => new CustomerWrite('delete', (int) self::db()->fetchOne('SELECT version FROM app_user WHERE email = ?', [self::ADDRESS]));
            self::getContainer()->get(StaffAccess::class)->trash($admin, $this->ids['account'], $write());
            self::getContainer()->get(StaffAccess::class)->delete($admin, $this->ids['account'], $write());
        } elseif ('customer' === $deleted) {
            $this->delete();
        } elseif ('line' === $deleted) {
            self::getContainer()->get(FilesystemAccountErasureLedger::class)->record($this->customer(), new \DateTimeImmutable('2031-03-02 10:00:00'));
        }
        $this->startOver();
        self::assertSame([], $this->found(), 'The new installation knows nobody.');
        $import = $this->import($path);
        self::assertSame([], $import->failedReplays);

        if (null === $deleted) {
            self::assertSame([$this->customer()], self::db()->fetchFirstColumn('SELECT id FROM customer'));
            self::assertSame([], array_diff(['customer_person.email', 'customer_address.postal', 'mail_delivery_report.address', 'mail_intent.address', 'mail_intent.payload', 'mail_suppression.address', 'post_comment.author_name', 'reset_mail_record.user_id'], $this->found()), 'The search sees what the move brought.');
            self::assertSame(1, $this->files());
            $this->delete();
        }
        // On the new installation no code can tell whose an address in the book of a company is; the dialog of the administration
        // tells staff to look there (plan 31, R-31-128). The import knows it, so it takes the address along with the person.
        self::assertSame(null !== $this->company && null === $deleted ? ['customer_address.postal'] : [], $this->found(), 'after the deletion');
        self::assertNull(self::db()->fetchOne("SELECT owner_id FROM customer_number WHERE issued = 'OLD-42'"));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_number_change'));
        self::assertSame(0, $this->files(), 'The mail file is gone.');
        $this->assertTheCompanyStays('line' !== $deleted);

        // The same file once more: whatever id the log names, nobody comes back.
        $this->startOver();
        self::assertSame([], $this->import($path)->failedReplays);
        self::assertSame([], $this->found(), 'after the same file again');
        self::assertSame(0, $this->files());
        $this->assertTheCompanyStays('line' !== $deleted);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function prepare(ContainerInterface $container): void
    {
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
    }

    /**
     * An old customer account with a row in every place that names it, and somebody with its address who is a customer already. A
     * company has a second person and a book of its own, which stay whatever happens to the first.
     *
     * @param 'company'|'person'|null $kind
     */
    private function plant(?string $kind): void
    {
        $db = self::db();
        $this->ids = ['account' => self::staff(self::ADDRESS, profiles: [Profile::Customer])];
        $previous = $db->fetchOne("SELECT issued FROM customer_number WHERE origin = 'legacy' AND owner_id = ?", [$this->ids['account']]);
        $db->executeStatement('UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE issued = ?', [$previous]);
        $db->insert('customer_number', ['issued' => 'OLD-42', 'origin' => 'legacy', 'owner_id' => $this->ids['account']]);
        $db->insert('customer_number_change', ['previous_number' => $previous, 'next_number' => 'OLD-42', 'origin' => 'legacy', 'owner_id' => $this->ids['account'], 'changed_at' => '2031-02-01 10:00:00']);
        $db->update('app_user', ['display_name' => self::CANARY], ['id' => $this->ids['account']]);
        self::sample($db, 'legacy_customer', ['user_id' => $this->ids['account'], 'default_id' => null]);
        self::sample($db, 'legacy_customer_address', ['user_id' => $this->ids['account'], 'postal' => '{"name":"' . self::CANARY . '","city":"Dormagen"}']);
        self::sample($db, 'invitation', ['user_id' => $this->ids['account'], 'entry' => 'account', 'purpose' => 'email-change', 'new_email' => 'wished-' . self::ADDRESS]);
        self::sample($db, 'password_reset_request', ['user_id' => $this->ids['account'], 'entry' => 'account']);
        self::sample($db, 'remember_device', ['user_id' => $this->ids['account'], 'entry' => 'account', 'label' => self::CANARY]);
        $this->comment($this->ids['account']);
        // One mail names the account, with its file, and one names nobody: only the private record beside it does.
        $this->mail('account-closed', $this->ids['account'], file: true);
        $this->mail('password-reset', null, 'admin', $this->ids['account']);
        self::sample($db, 'mail_suppression', ['address' => self::FORMER, 'lifted_at' => null]);

        if (null === $kind) {
            return;
        }
        $this->ids += self::customerSample(self::ADDRESS, person: ['first_name' => 'Known', 'last_name' => self::CANARY, 'profile_source' => 'customer'], customer: ['source' => 'customer', 'revision' => 1, 'kind' => $kind, 'company_name' => 'company' === $kind ? 'Example Ltd' : null]);
        $own = 'company' === $kind ? 'Example Ltd' : self::CANARY;

        if ('company' === $kind) {
            $this->company = $this->ids['customer'];
            unset($this->ids['customer']);
            self::sample($db, 'customer_person', ['customer_id' => $this->company, 'email' => 'colleague@example.org', 'locale' => 'en', 'profile_source' => 'staff', 'held_since' => null]);
        }

        foreach (['' => $own, $this->ids['person'] => self::CANARY] as $person => $value) {
            self::sample($db, 'customer_contact', ['customer_id' => $this->customer(), 'person_id' => '' === $person ? null : $person, 'kind' => 'phone', 'value' => $value]);
        }
        self::sample($db, 'customer_address', ['customer_id' => $this->customer(), 'source' => 'staff', 'postal' => '{"lastName":"' . $own . '","street":"1","city":"1","country":"DE"}']);
        self::sample($db, 'customer_registration', ['email' => self::ADDRESS, 'pending_email' => null, 'status' => 'trash', 'last_name' => self::CANARY, 'locale' => 'en']);
        $this->comment($this->ids['person']);
        // Mails from before the account of the customer area and mails of that account: each names its own id.
        $this->mail('account-registration', $this->ids['person']);
        $this->mail('account-exists', null, 'person', $this->ids['person']);
        $this->ids['login'] = (string) self::sample($db, 'customer_account', ['person_id' => $this->ids['person'], 'status' => 'active', 'deactivated_from' => null])['id'];
        $this->mail('password-changed', $this->ids['login']);
        $this->mail('password-reset', null, 'account', $this->ids['login']);
    }

    private function comment(string $author): void
    {
        self::sample(self::db(), 'post_comment', ['author_kind' => 'customer', 'account_id' => $author, 'author_name' => self::CANARY, 'author_email' => null, 'locale' => 'en', 'status' => 'approved', 'parent_id' => null]);
    }

    private function mail(string $occasion, ?string $owner, ?string $entry = null, ?string $account = null, bool $file = false): void
    {
        $snapshot = array_fill_keys(['snapshot_path', 'snapshot_sha256', 'snapshot_sidecar_sha256', 'snapshot_size'], null);
        $mail = self::sample(self::db(), 'mail_intent', ['occasion' => $occasion, 'role' => 'customer', 'address' => self::FORMER, 'account_owner_id' => $owner, 'recipient_name' => self::CANARY, 'subject' => self::CANARY, 'payload' => '{"to":"' . self::CANARY . '"}', 'status' => 'accepted'] + $snapshot);
        self::sample(self::db(), 'mail_delivery_report', ['intent_id' => $mail['id'], 'address' => self::FORMER]);

        if (null !== $entry) {
            self::sample(self::db(), 'reset_mail_record', ['id' => $mail['record_id'], 'user_id' => $account, 'entry' => $entry]);
        }

        if ($file) {
            $path = '2031/03/' . $mail['id'] . '.eml';
            $files = new Filesystem();
            $files->mkdir($this->root . '/mail/2031/03', 0700);

            foreach (['' => 'To: ' . self::FORMER, '.json' => '{}'] as $suffix => $text) {
                $files->dumpFile($this->root . '/mail/' . $path . $suffix, $text);
                $files->chmod($this->root . '/mail/' . $path . $suffix, 0600);
            }
            self::db()->update('mail_intent', ['snapshot_path' => $path, 'snapshot_sha256' => hash('sha256', 'To: ' . self::FORMER), 'snapshot_sidecar_sha256' => hash('sha256', '{}'), 'snapshot_size' => \strlen('To: ' . self::FORMER)], ['id' => $mail['id']]);
        }
    }

    /**
     * A table or a column that is new comes here first: plant a row of the person in it, or say why it holds none.
     *
     * @param list<string> $planted
     */
    private function assertEveryPlaceIsKnown(array $planted): void
    {
        $tables = array_map(static fn (string $place): string => explode('.', $place)[0], $planted);
        $missing = isset($this->ids['person']) ? [] : ['customer', 'customer_person', 'customer_contact', 'customer_address', 'customer_account'];
        $carried = self::getContainer()->get(CarriedTables::class)->stored();
        self::assertSame([], array_values(array_diff($carried, $tables, $missing, array_keys(self::NO_CUSTOMER))), 'A new table of the record file: who deletes the rows of a customer in it?');
        $named = [];

        foreach (array_filter(self::allTables(self::db()), static fn (string $table): bool => '' !== $table && !\in_array($table, $missing, true)) as $table) {
            foreach (array_keys(self::columnsOf(self::db(), $table)) as $column) {
                if (1 === preg_match('~(?:^|_)(?:user|account|customer|person|owner)_id$~', $column)) {
                    $named[] = $table . '.' . $column;
                }
            }
        }
        self::assertSame([], array_values(array_diff($named, $planted, self::NO_OWNER)), 'A new column that names an owner: plant the person in it.');
    }

    /** A new installation: the database of the old one is gone, and the volume with the record file and the erasure logs is kept. */
    private function startOver(): void
    {
        $this->rebuild();

        foreach (['customer_registration', 'password_reset_request', 'remember_device', 'mail_delivery_report', 'mail_suppression', 'messenger_messages'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
    }

    /** With its colleague, its own address and its own contact detail; or nothing of it, when the log names the company itself. */
    private function assertTheCompanyStays(bool $stays): void
    {
        if (null === $this->company) {
            return;
        }
        $rows = static fn (string $sql): array => self::db()->fetchFirstColumn($sql);
        self::assertSame($stays ? [$this->company] : [], $rows('SELECT id FROM customer'));
        self::assertSame($stays ? ['colleague@example.org'] : [], $rows('SELECT email FROM customer_person'));
        self::assertSame($stays ? ['Example Ltd'] : [], $rows('SELECT value FROM customer_contact'));
        self::assertCount($stays ? 1 : 0, array_filter($rows('SELECT postal FROM customer_address'), static fn (mixed $postal): bool => str_contains((string) $postal, 'Example Ltd')));
    }

    private function customer(): string
    {
        return $this->company ?? $this->ids['customer'] ?? RecordReferences::customerIdOf($this->ids['account']);
    }

    /** The customer goes; of a company only the person. */
    private function delete(): void
    {
        $people = self::getContainer()->get(ManagePeople::class);
        $id = $this->customer();
        $revision = static fn (): int => $people->one($id)->customer->revision;

        if (null !== $this->company) {
            $people->erasePerson('operator', $id, $this->ids['person'], $revision());

            return;
        }
        $people->trash('operator', $id, $revision());
        $people->delete('operator', $id, $revision());
    }

    /**
     * Every column that holds the canary or an id of the person. The owner of an emptied mail is left out: Mail keeps the id
     * for its budgets, and it names nobody any more.
     *
     * @param string ...$more other ids to look for
     *
     * @return list<string>
     */
    private function found(string ...$more): array
    {
        $found = [];
        $pattern = '~' . implode('|', [self::CANARY, ...array_values($this->ids), ...$more]) . '~i';

        foreach (self::allTables(self::db()) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                foreach ($row as $column => $value) {
                    $emptied = 'mail_intent' === $table && 'account_owner_id' === $column && str_starts_with((string) $row['address'], 'anonymized:');

                    if (!$emptied && 1 === preg_match($pattern, \is_resource($value) ? (string) stream_get_contents($value) : (string) $value)) {
                        $found[$table . '.' . $column] = true;
                    }
                }
            }
        }
        ksort($found);

        return array_keys($found);
    }

    /** How many files of the private mail folder name the person. */
    private function files(): int
    {
        return is_dir($this->root . '/mail') ? Finder::create()->files()->in($this->root . '/mail')->ignoreDotFiles(false)->contains(self::CANARY)->count() : 0;
    }
}
