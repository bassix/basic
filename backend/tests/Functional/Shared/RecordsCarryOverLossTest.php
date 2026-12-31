<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Content\Infrastructure\Persistence\CarriedAddresses;
use App\Core\Customers\Infrastructure\Persistence\CarriedCustomers;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\LeftBehind;
use App\Tests\Support\CarryOver;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Types\Type;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/**
 * No record is lost without a word (#2600), as a property. The old site, the record file and the new installation before the import: every
 * value of every row is afterwards in the same row and column, or it has a place in PLACES, or the output names it.
 */
#[Group('critical')]
final class RecordsCarryOverLossTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** @var array<string, array<string, array<string, bool|int|string|null>>> every table afterwards, by key */
    private array $after = [];

    private string $output = '';

    /** @var array<string, array<string, array<string, bool|int|string|null>>> the old site */
    private array $old = [];

    private string $oldPage = '';

    private string $newPage = '';

    /** @var array<string, string> ids by the name of the row in this test */
    private array $ids = [];

    protected function tearDown(): void
    {
        self::$number = null;
        new Filesystem()->remove($this->root);
        parent::tearDown();
    }

    public function testEveryValueIsThereAfterwardsOrNamed(): void
    {
        self::$number = 5000;
        $this->oldSite();
        $tables = array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper);
        $files = $this->contents('attachments', 'mail/2031/03');
        $old = $this->snapshot([...array_keys($tables), ...array_keys(LeftBehind::TRANSLATED)]);
        self::assertSame([], array_keys(array_filter($old, static fn (array $rows): bool => [] === $rows)), 'every table has a row');
        $export = $this->command('app:records:export', ['--accept' => ['waiting-mail', 'newsletter-sending']]);
        $path = (string) array_key_first($this->contents('carry-over'));
        $file = [];

        foreach ($this->rowsOf($path) as $table => $rows) {
            foreach ($rows as $row) {
                $file[$table][$this->key($table, $row)] = $row;
            }
        }

        $this->newSite();
        $all = self::getContainer()->get(LeftBehind::class)->tables();
        $before = $this->snapshot($all);
        $logs = $this->contents('mail');
        self::assertCount(3, $logs);
        $import = $this->command('app:records:import', ['file' => $path]);
        $this->after = $this->snapshot($all);
        $this->old = $old;
        $lost = $used = [];
        $places = $this->places();

        foreach (['old site' => [$old, $export . $import], 'record file' => [$file, $import], 'new installation' => [$before, $import]] as $origin => [$rows, $output]) {
            $this->output = $output;

            foreach ($rows as $table => $records) {
                foreach ($records as $key => $row) {
                    foreach ($row as $column => $value) {
                        if (null === $value || $value === ($this->after[$table][$key][$column] ?? null)) {
                            continue;
                        }
                        $found = array_search((string) $key, $this->ids, true);
                        $name = false === $found ? (string) $key : $found;
                        $place = $this->placeOf($places, $origin, $table, $column, $name);
                        $used[$place ?? ''] = true;

                        if (null === $place || !$places[$place][1]($value, $row, (string) $key, $column, $table)) {
                            $lost[] = $origin . ': ' . $table . '.' . $column . ' of ' . $name;
                        }
                    }
                }
            }
        }
        self::assertSame([], $lost);
        self::assertSame([], array_values(array_diff(array_keys($places), array_keys($used))), 'A place that nothing uses hides a loss later. Take it out.');
        // An own default address stays, a missing one is filled from the old account.
        self::assertSame([
            'full' => ['customer_address full billing', 'customer_address full shipping'],
            'half' => ['customer_address half billing', 'legacy_customer_address half'],
            'bare' => ['legacy_customer_address bare', 'legacy_customer_address bare'],
        ], array_map(fn (string $person): array => array_map(fn (string $use): string|false => array_search($this->after['customer'][$this->ids['customer ' . $person]]['default_' . $use . '_address_id'], $this->ids, true), ['billing', 'shipping']), ['full' => 'full', 'half' => 'half', 'bare' => 'bare']));
        self::assertSame($files, array_intersect_key($this->contents('attachments', 'mail/2031/03'), $files), 'private files');

        foreach ($logs as $log => $lines) {
            self::assertSame($lines, substr($this->contents('mail')[$log], 0, \strlen($lines)), 'no line of an erasure log goes');
        }
    }

    /**
     * Where a value went that is not in its old row and column, with the reason. The closure proves it; `on purpose` means that nothing
     * can be proved, because the value has no meaning in the new installation. `row *` is about all columns of one row of this test.
     *
     * @return array<string, array{string, \Closure(bool|int|string, array<string, bool|int|string|null>, string, string, string): bool}>
     */
    private function places(): array
    {
        $onPurpose = static fn (): bool => true;
        $erased = fn (): bool => str_contains($this->output, 'erased again');
        $person = fn (array $row): array => $this->person((string) $row['email']);
        $account = fn (array $row): array => $this->person((string) $this->old['app_user'][$row['user_id']]['email']);
        $address = fn (string $key): array => $this->after['customer_address'][$key] ?? [];
        // A reference inside the file names a customer, or a person and means the customer.
        $customer = fn (array $row): string => (string) ($this->after['customer_person'][$row['id']]['customer_id'] ?? $row['id']);
        $counted = 'the export counts them';

        return [
            'reference:counter.*'    => ['same counter', fn ($value): bool => [$value] === array_column($this->after['customer_number_counter'], 'last_value')],
            'reference:correction.*' => ['same audit values', fn ($value, array $row, string $key, string $column): bool => $value === $this->after['customer_number_change'][$key][$column]],
            'reference:number.*'     => ['same reservation even after replay', fn ($value, array $row, string $key, string $column): bool => ($value === RecordReferences::customerIdOf($this->ids['app_user erased']) ? null : $value) === $this->after['customer_number'][$key][$column]],
            'customer_number.*'      => ['converted owners keep their number unless the customer already has one', $this->movedNumber(...)],
            'initial counter'        => ['the live counter replaces the initial value', fn ($value): bool => 10000 === (int) $value && $this->old['customer_number_counter'] === $this->after['customer_number_counter']],
            // Persons
            'app_user.id'                        => ['a customer is a person with an id of their own when somebody or the staff account has it', fn ($value, array $row): bool => $row['email'] === $person($row)['email']],
            'app_user.email'                     => ['the address of the person', fn ($value, array $row): bool => $row['email'] === $person($row)['email']],
            'app_user.display_name'              => ['the last name of the person, or the output names it', fn ($value, array $row): bool => $value === $person($row)['last_name'] || $this->named(CarriedCustomers::OTHER_NAME, (string) $value)],
            'app_user.locale'                    => ['the language of the person, or the output names it', fn ($value, array $row): bool => $value === $person($row)['locale'] || $this->named(CarriedCustomers::OTHER_NAME, (string) $value)],
            'app_user.status'                    => ['an active or invited customer arrives active, a blocked one in the trash, a person of a company with a deactivated account, and the output names whom that changes', fn ($value, array $row): bool => $this->named(CarriedCustomers::LOCKED, $person($row)['id']) || $person($row)['status'] === (\in_array($value, ['trash', 'deactivated'], true) ? 'trash' : 'active') && ('deactivated' !== $value || $this->named(CarriedCustomers::BLOCKED, $person($row)['id']))],
            'app_user.password_hash'             => ['customers choose a new password (R-31-52)', fn (): bool => str_contains($this->output, 'Customers who need a new password: 6.')],
            'app_user.created_at'                => ['a person who was one before keeps their own time', fn ($value, array $row): bool => $value === $person($row)['created_at'] || isset($this->old['customer'][$person($row)['id']])],
            'app_user.profiles'                  => ['the profile ROLE_CUSTOMER is the person now; the others stay with the staff account', fn ($value, array $row, string $key): bool => $row['email'] === $person($row)['email'] && (json_decode((string) $value, true) === ['ROLE_CUSTOMER'] || '["ROLE_EDITORIAL"]' === $this->after['app_user'][$key]['profiles'])],
            'app_user.prior_status'              => ['state of an account that no longer exists', $onPurpose],
            'app_user.deactivated_from'          => ['the same', $onPurpose],
            'app_user.version'                   => ['edit counter of that account', $onPurpose],
            'app_user.security_version'          => ['counter of its sessions', $onPurpose],
            'app_user.registered_at'             => ['time of a sign-up that has to be repeated', $onPurpose],
            'app_user.registration_expired'      => ['the same', $onPurpose],
            'app_user.last_login_at'             => ['last sign-in of an account that no longer exists', $onPurpose],
            'app_user.locale_chosen_at'          => ['the same', $onPurpose],
            'row app_user unconfirmed'           => ['a sign-up that was never confirmed; ' . $counted, fn (): bool => str_contains($this->output, '1 × app_user (sign-ups of customers who never confirmed their address)')],
            'reference:absent.*'                 => ['whose id it is, for a mail that names it; nobody has the id afterwards', fn ($value, array $row, string $key): bool => 'account' === $row['kind'] && [] === array_filter(['app_user', 'customer', 'customer_person', 'customer_account'], fn (string $table): bool => isset($this->after[$table][$key]))],
            'customer.status'                    => ['a blocked account blocks the person too', fn ($value, array $row): bool => $this->named(CarriedCustomers::BLOCKED, (string) $row['id'])],
            'legacy_customer.user_id'            => ['the owner is the person', fn ($value, array $row): bool => '' !== $account($row)['id']],
            'legacy_customer.revision'           => ['edit mark of the old address book', $onPurpose],
            'legacy_customer.default_id'         => ['default address of the person for both uses, or the output names the use, or the company that takes none', fn ($value, array $row): bool => $this->named(CarriedCustomers::PRIVATE_ADDRESSES, $account($row)['id']) || $this->isDefaultOrNamed((string) $value, $account($row), ['billing', 'shipping'])],
            'legacy_customer_address.id'         => ['row of customer_address', fn ($value, array $row, string $key): bool => $value === $address($key)['id']],
            'legacy_customer_address.user_id'    => ['its owner is the person', fn ($value, array $row, string $key): bool => $account($row)['id'] === $address($key)['customer_id']],
            'legacy_customer_address.created_at' => ['the same row', fn ($value, array $row, string $key): bool => $value === $address($key)['created_at']],
            'legacy_customer_address.postal'     => ['one field for the name became two (R-31-64)', fn ($value, array $row, string $key): bool => ['firstName' => '', 'lastName' => json_decode((string) $value, true)['name'], 'street' => json_decode((string) $value, true)['street']] === json_decode((string) $address($key)['postal'], true)],
            'reference:customer.id'              => ['reference inside the file', fn ($value, array $row): bool => isset($this->after['customer'][$customer($row)])],
            'reference:customer.person'          => ['the main person of the customer', fn ($value, array $row): bool => $value === $this->after['customer'][$customer($row)]['main_person_id']],
            'reference:customer.account'         => ['reference inside the file; the comments show it', $onPurpose],
            'reference:customer.blocked'         => ['what the output has to say', fn ($value, array $row): bool => false === $value || $this->named(CarriedCustomers::BLOCKED, $customer($row)) || $this->named(CarriedCustomers::LOCKED, $customer($row))],
            'reference:customer.hidden'          => ['what the output has to say, and what goes with the person', fn ($value, array $row): bool => $this->named(CarriedCustomers::PRIVATE_ADDRESSES, $customer($row))],
            'reference:customer.trashed'         => ['what the output has to say', fn ($value, array $row): bool => false === $value || $this->named(CarriedCustomers::TRASHED, $customer($row))],
            'reference:customer.billing'         => ['default address, or the output names it', fn ($value, array $row): bool => $this->isDefaultOrNamed((string) $value, $this->after['customer'][$customer($row)], ['billing'])],
            'reference:customer.shipping'        => ['the same', fn ($value, array $row): bool => $this->isDefaultOrNamed((string) $value, $this->after['customer'][$customer($row)], ['shipping'])],
            'reference:customer.name'            => ['the output names it', fn ($value): bool => $this->named(CarriedCustomers::OTHER_NAME, (string) $value)],
            'reference:customer.locale'          => ['the output names it', fn ($value): bool => $this->named(CarriedCustomers::OTHER_NAME, (string) $value)],
            'reset_mail_record.*'                => ['link between a mail and an old account, now under the id of the person', fn ($value, array $row): bool => 'person' === ($this->after['reset_mail_record'][$row['id']]['entry'] ?? null) && isset($this->after['customer_person'][(string) $this->after['reset_mail_record'][$row['id']]['user_id']])],
            'reference:customer_mail.*'          => ['reference inside the file, for the erasure of a person', fn ($value, array $row): bool => \in_array($row['id'], array_column($this->after['mail_intent'], 'record_id'), true)],

            // Comments, addresses, pictures
            'post_comment.post_id'      => ['the page with the same address in the content set', fn ($value): bool => $value === $this->oldPage && isset($this->after['page'][$this->newPage])],
            'post_comment.account_id'   => ['the person of the account', fn ($value, array $row): bool => $value === $this->ids['app_user full'] && $this->after['post_comment'][$row['id']]['account_id'] === $this->ids['customer_person full']],
            'reference:address.owner'   => ['reference inside the file', $onPurpose],
            'reference:address.locale'  => ['the same', $onPurpose],
            'reference:address.post'    => ['the same', $onPurpose],
            'reference:address.current' => ['an address of the new site, or the output names it', fn ($value, array $row): bool => $this->leadsOnOrNamed((string) $value, $row)],
            'reference:address.former'  => ['the same for each of them', fn ($value, array $row): bool => [] === array_filter((array) json_decode((string) $value, true), fn (mixed $path): bool => !\is_string($path) || !$this->leadsOnOrNamed($path, $row))],
            'reference:media.id'        => ['the picture of the content set has another id', fn ($value, array $row): bool => \in_array($row['asset_key'], array_column($this->after['media_asset'], 'asset_key'), true)],
            'reference:media.asset_key' => ['the same', fn ($value): bool => \in_array($value, array_column($this->after['media_asset'], 'asset_key'), true)],

            // Newsletter, mail
            'newsletter_campaign.content'       => ['the picture has the id of the content set', fn ($value, array $row): bool => str_replace($this->ids['media_asset summer'], $this->ids['media_asset summer in the set'], (string) $value) === $this->after['newsletter_campaign'][$row['id']]['content']],
            'row newsletter_campaign scheduled' => ['arrives as a draft without its date', fn ($value, array $row): bool => $this->named('Scheduled newsletters that arrive as a draft', (string) $row['id'])],
            'row newsletter_campaign sending'   => ['arrives paused', fn ($value, array $row): bool => $this->named('Newsletters in delivery that arrive paused', (string) $row['id'])],
            'mail_intent.*'                     => ['a mail that still waited arrives cancelled', fn ($value, array $row): bool => $this->named('Waiting mails that arrive cancelled', (string) $row['id'])],
            'mail_archive.*'                    => ['a copy that still waited is skipped', fn ($value, array $row): bool => $this->named('Copies for the Sent folder that are never stored there', (string) $row['id'])],
            'row contact_attachment unclaimed'  => ['an upload that no enquiry claimed; ' . $counted, fn (): bool => str_contains($this->output, 'uploads that no enquiry claimed')],

            // Settings, modules, statistics
            'settings.home_page_id'        => ['the home page is one of the content set', fn (): bool => ['from-the-set'] === array_column($this->after['settings'], 'home_page_id')],
            'settings.blog_view'           => ['the value lives in module_settings, the column goes with v4.0.0', $onPurpose],
            'settings.default_share_image' => ['the picture is not in the content set', fn ($value): bool => $this->named('The picture for shared links is not in the content set', (string) $value)],
            'module_state.*'               => ['a module that this release does not have', fn ($value, array $row): bool => $this->named('Settings of a module that this release does not have', (string) $row['module_id'])],
            'module_settings.*'            => ['the same', fn ($value, array $row): bool => $this->named('Settings of a module that this release does not have', (string) $row['module'])],
            'insights_daily.*'             => ['two paths are one without the person in them, and their numbers are added', fn (): bool => $this->hits($this->after, ':token') === $this->hits($this->old, ':token') + $this->hits($this->old, 'name%40example.org')],

            // The new installation: what the seed and the content set wrote
            'new installation *'    => ['the live site wins; the output names table, row and column', fn ($value, array $row, string $key, string $column, string $table): bool => $this->gaveWay($table . ' ' . $key, $column)],
            'new installation list' => ['the list of the live site with the same key has the same value', fn ($value, array $row, string $key, string $column): bool => $this->after['newsletter_list'][$this->ids['newsletter_list default']][$column] === $value],
            'new installation time' => ['time or edit counter of a row that gave way', $onPurpose],

            // Persons who were erased after the export
            'erased row'                      => ['the whole row goes', $erased],
            'erased post_comment.account_id'  => ['the comment stays without its author', $erased],
            'erased post_comment.author_name' => ['the same', $erased],
            'erased mail_suppression.address' => ['the address stays blocked, but not in plain text', fn ($value, array $row): bool => $erased() && str_starts_with((string) $this->after['mail_suppression'][$row['id']]['address'], 'anonymized:')],
            'erased mail_intent.*'            => ['the mail stays without the person', fn ($value, array $row): bool => $erased() && str_starts_with((string) $this->after['mail_intent'][$row['id']]['address'], 'anonymized:')],
        ];
    }

    /** @param array<string, array{string, \Closure}> $places */
    private function placeOf(array $places, string $origin, string $table, string $column, string $name): ?string
    {
        if ('new installation' === $origin && 'customer_number_counter' === $table) {
            return 'initial counter';
        }

        if ('new installation' === $origin) {
            return match (true) {
                'version' === $column || str_ends_with($column, '_at')                              => 'new installation time',
                'newsletter_list' === $table && \in_array($column, ['list_key', 'is_public'], true) => 'new installation list',
                default                                                                             => 'new installation *',
            };
        }
        $gone = \in_array($table, ['app_user', 'customer', 'customer_person', 'customer_address', 'reference:customer', 'reference:customer_mail', 'legacy_customer', 'legacy_customer_address', 'reset_mail_record', 'contact_request', 'newsletter_subscriber', 'newsletter_consent', 'newsletter_list_member'], true);
        $erased = str_contains($name, ' erased') || str_contains($name, $this->ids['app_user erased']) || str_contains($name, RecordReferences::customerIdOf($this->ids['app_user erased'])) || str_ends_with($name, 'reset erased');
        $candidates = 'reference:absent' === $table ? [$table . '.*'] : ($erased ? ($gone ? ['erased row'] : ['erased ' . $table . '.' . $column, 'erased ' . $table . '.*', $table . '.' . $column]) : ['row ' . $name, $table . '.' . $column, $table . '.*']);

        return array_find($candidates, static fn (string $place): bool => isset($places[$place]));
    }

    /** @param array<string, mixed> $row */
    private function movedNumber(mixed $value, array $row, string $key): bool
    {
        $id = $row['owner_id'];
        $after = $this->after['customer_number'][$key];

        if ('legacy' !== $row['origin'] || $key !== $after['issued']) {
            return false;
        }
        $email = $this->old['app_user'][$id]['email'];
        $already = array_any($this->old['customer_person'], static fn (array $person): bool => $person['email'] === $email);

        if ($already || in_array($id, [$this->ids['app_user erased'], $this->ids['app_user unconfirmed']], true)) {
            return null === $after['owner_id'] && null === $after['origin'];
        }

        return 'record' === $after['origin'] && $this->person((string) $email)['id'] === $after['owner_id'];
    }

    /** @return array{id: string, email: string, last_name: string, locale: string, status: string, created_at: string, default_billing_address_id: string, default_shipping_address_id: string} */
    private function person(string $email): array
    {
        $person = array_find($this->after['customer_person'], static fn (array $row): bool => $email === $row['email']);
        self::assertIsArray($person, 'A person is gone: ' . $email);
        // The id is the customer's: the output lists it, because staff open the customer by it.
        $row = $this->after['customer'][(string) $person['customer_id']] + $person;
        $text = static fn (string $column): string => (string) ($row[$column] ?? '');

        return ['id' => $text('id'), 'email' => $text('email'), 'last_name' => $text('last_name'), 'locale' => $text('locale'), 'status' => $text('status'), 'created_at' => $text('created_at'), 'default_billing_address_id' => $text('default_billing_address_id'), 'default_shipping_address_id' => $text('default_shipping_address_id')];
    }

    /**
     * @param array<string, bool|int|string|null> $person
     * @param list<string>                        $uses
     */
    private function isDefaultOrNamed(string $address, array $person, array $uses): bool
    {
        return [] === array_filter($uses, fn (string $use): bool => $address !== $person['default_' . $use . '_address_id'] && !$this->named(CarriedCustomers::OTHER_DEFAULT, $person['id'] . ': ' . $address . ' (' . $use . ')'));
    }

    /**
     * An old address leads to the page or Group that the address of today leads to, or the output says that it does not.
     *
     * @param array<string, bool|int|string|null> $row
     */
    private function leadsOnOrNamed(string $path, array $row): bool
    {
        $owners = array_map(static fn (array $address): string => (string) ($address['page_id'] ?? $address['entry_id']), array_column($this->after['page_path'], null, 'path'));
        $today = $owners[(string) $row['current']] ?? null;

        if ($row['owner'] === $this->oldPage && $today !== $this->newPage) {
            return false;
        }

        return match (true) {
            // A post is also found by the last part of its address.
            null === $today                     => $this->named($path === $row['current'] ? CarriedAddresses::DEAD : CarriedAddresses::UNMATCHED, '/de/' . $path),
            $today === ($owners[$path] ?? null) => true,
            default                             => $this->named(CarriedAddresses::TAKEN, '/de/' . $path),
        };
    }

    private function gaveWay(string $key, string $column): bool
    {
        return 1 === preg_match('/^  ' . preg_quote(str_replace('|', ' ', $key), '/') . ': .*\b' . $column . '\b/m', $this->output);
    }

    /** @param array<string, array<string, array<string, bool|int|string|null>>> $rows */
    private function hits(array $rows, string $person): int
    {
        return (int) $rows['insights_daily']['2031-03-01|page|/en/profile/' . $person]['hits'];
    }

    /** Whether the output has this message with this item below it. */
    private function named(string $message, string $item): bool
    {
        return 1 === preg_match('/^' . preg_quote($message, '/') . ': \d+\n(?:  .*\n)*?  .*' . preg_quote($item, '/') . '/m', $this->output);
    }

    /** Every rule that joins, moves or drops something has at least one row here. */
    private function oldSite(): void
    {
        $this->empty();
        $customer = '["ROLE_CUSTOMER"]';
        $active = ['status' => 'active', 'prior_status' => null, 'deactivated_from' => null];
        $staff = $this->row('app_user', 'editor', $active + ['email' => 'editor@example.org', 'profiles' => '["ROLE_EDITORIAL"]']);

        // A person with this address is there already: with both default addresses, with one, with none.
        foreach (['full' => ['billing', 'shipping'], 'half' => ['billing'], 'bare' => []] as $name => $defaults) {
            $person = $this->customer($name, $name . '@example.org');
            $account = $this->row('app_user', $name, $active + ['email' => $name . '@example.org', 'profiles' => $customer]);

            foreach ($defaults as $use) {
                self::db()->update('customer', ['default_' . $use . '_address_id' => $this->row('customer_address', $name . ' ' . $use, ['customer_id' => $person])], ['id' => $person]);
            }
            $this->oldAddress($name, $account);
        }
        $this->oldAddress('new', $this->row('app_user', 'new', $active + ['email' => 'new@example.org', 'profiles' => $customer]));
        $this->oldAddress('both areas', $this->row('app_user', 'both areas', $active + ['email' => 'both@example.org', 'profiles' => '["ROLE_EDITORIAL","ROLE_CUSTOMER"]']));
        $this->oldAddress('erased', $erased = $this->row('app_user', 'erased', $active + ['email' => 'erased@example.org', 'profiles' => $customer]));
        // Blocked: with a person of that address and without.
        $this->customer('blocked', 'blocked@example.org');
        $this->row('customer_contact', 'full', ['customer_id' => $this->ids['customer full'], 'person_id' => $this->ids['customer_person full']]);
        $this->row('customer_contact', 'full office', ['customer_id' => $this->ids['customer full'], 'person_id' => null]);
        $this->row('app_user', 'blocked', ['email' => 'blocked@example.org', 'profiles' => $customer, 'status' => 'deactivated', 'prior_status' => null, 'deactivated_from' => 'active']);
        $this->row('app_user', 'in the trash', ['email' => 'trash@example.org', 'profiles' => $customer, 'status' => 'trash', 'prior_status' => 'active', 'deactivated_from' => null]);
        // Blocked, with addresses, and a person of a company.
        $this->customer('firm', 'firm@example.org');
        self::db()->update('customer', ['kind' => 'company'], ['id' => $this->ids['customer firm']]);
        $this->oldAddress('firm', $this->row('app_user', 'firm', ['email' => 'firm@example.org', 'profiles' => $customer, 'status' => 'deactivated', 'prior_status' => null, 'deactivated_from' => 'active']));
        // Invited: a new person, and one who has an account already. Never confirmed: stays behind.
        $open = ['profiles' => $customer, 'status' => 'pending', 'prior_status' => null, 'deactivated_from' => null, 'password_hash' => null];
        $this->row('app_user', 'invited', $open + ['email' => 'invited@example.org', 'registered_at' => null]);
        $this->row('app_user', 'invited twice', $open + ['email' => 'twice@example.org', 'registered_at' => null]);
        $this->customer('invited twice', 'twice@example.org');
        $this->row('customer_account', 'invited twice', ['person_id' => $this->ids['customer_person invited twice'], 'status' => 'active']);
        $this->row('app_user', 'unconfirmed', $open + ['email' => 'unconfirmed@example.org']);

        $owner = $this->ids['customer full'];
        $previous = self::db()->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [$owner]);
        self::db()->executeStatement('UPDATE customer_number SET origin = NULL, owner_id = NULL WHERE issued = ?', [$previous]);
        self::db()->insert('customer_number', ['issued' => 'EX-42', 'origin' => 'record', 'owner_id' => $owner]);
        self::db()->insert('customer_number_change', ['previous_number' => $previous, 'next_number' => 'EX-42', 'owner_id' => $owner, 'origin' => 'record', 'changed_at' => '2031-02-01 10:00:00']);
        // Pages: found by the address, by the last part, a Group, one address is taken, two owners have no place in the new site.
        $services = $this->oldPage = $this->page('page', 'services', ['services-old', 'taken']);
        $this->page('post', 'blog/hello', ['blog/hallo']);
        $gone = $this->page('page', 'party', ['summer-party']);
        $this->group('magazine', ['topics']);
        $this->group('vanished', ['also-gone']);

        $full = $this->ids['app_user full'];
        $this->row('post_comment', 'of a customer', ['post_id' => $services, 'locale' => 'de', 'author_kind' => 'customer', 'account_id' => $full]);
        $this->row('post_comment', 'of nobody', ['post_id' => $gone, 'locale' => 'de', 'author_kind' => 'guest', 'account_id' => null]);
        $this->row('post_comment', 'erased', ['post_id' => $services, 'locale' => 'de', 'author_kind' => 'customer', 'account_id' => $erased]);

        $enquiry = $this->row('contact_request', 'kept', ['status' => 'new', 'prior_status' => null, 'assignee_id' => $staff]);
        $this->row('contact_request', 'erased', ['status' => 'new', 'prior_status' => null, 'assignee_id' => null]);
        $this->row('contact_reply', 'kept', ['contact_id' => $enquiry, 'author_id' => $staff]);
        $this->row('contact_activity', 'kept', ['contact_id' => $enquiry, 'author_id' => $staff]);
        $this->file('attachments/' . $this->row('contact_attachment', 'kept', ['contact_id' => $enquiry]));
        $this->row('contact_attachment', 'unclaimed', ['contact_id' => null]);
        $this->row('contact_deletion', 'older');
        $this->row('contact_import_cursor', 'inbox');

        $mail = Uuid::v7()->toRfc4122();
        $this->row('mail_account', 'live');
        $this->row('mail_intent', 'sent', ['id' => $mail, 'status' => 'accepted', 'snapshot_path' => '2031/03/' . $mail . '.eml', 'account_owner_id' => $staff]);
        $this->file('mail/2031/03/' . $mail . '.eml');
        $this->file('mail/2031/03/' . $mail . '.eml.json');

        foreach (['queued', 'sending'] as $status) {
            $this->row('mail_intent', $status, ['status' => $status, 'snapshot_path' => null, 'account_owner_id' => null]);
        }
        $this->row('mail_event', 'sent', ['intent_id' => $mail]);
        $this->row('mail_delivery_report', 'sent', ['intent_id' => $mail]);

        foreach (['stored', 'pending', 'storing'] as $status) {
            $this->row('mail_archive', $status, ['intent_id' => 'stored' === $status ? $mail : $this->ids['mail_intent ' . ('pending' === $status ? 'queued' : 'sending')], 'status' => $status]);
        }
        $this->row('mail_suppression', 'kept', ['address' => 'editor@example.org', 'lifted_at' => null]);
        $this->row('mail_suppression', 'erased', ['address' => 'erased@example.org', 'lifted_at' => null]);
        $this->row('mail_bounce_cursor', 'inbox');

        foreach (['editor' => $staff, 'full' => $full, 'erased' => $erased] as $name => $account) {
            $this->row('mail_intent', 'reset ' . $name, ['occasion' => 'password-reset', 'status' => 'accepted', 'snapshot_path' => null, 'account_owner_id' => null, 'record_id' => $this->row('reset_mail_record', $name, ['user_id' => $account, 'entry' => 'admin'])]);
        }

        $list = $this->row('newsletter_list', 'own');
        // The seed of the new installation writes a list with this key and an id of its own.
        $this->row('newsletter_list', 'default', ['list_key' => 'newsletter']);

        foreach (['kept', 'erased'] as $name) {
            $subscriber = $this->row('newsletter_subscriber', $name, ['email' => $name . '-reader@example.org', 'status' => 'confirmed', 'restoration_status' => null]);
            $this->row('newsletter_consent', $name, ['subscriber_id' => $subscriber]);
            $this->row('newsletter_list_member', $name, ['list_id' => $list, 'subscriber_id' => $subscriber]);
        }
        $this->row('newsletter_segment', 'own');
        $picture = $this->row('media_asset', 'summer', ['asset_key' => 'summer', 'folder_id' => null]);

        foreach (['sent' => $picture, 'draft' => Uuid::v7()->toRfc4122(), 'scheduled' => null, 'sending' => null] as $status => $media) {
            $this->row('newsletter_campaign', $status, ['status' => $status, 'content' => '{"de":{"body":"' . $status . (null === $media ? '' : ' ![](media:' . $media . ')') . '"}}']);
        }
        $this->row('newsletter_campaign_recipient', 'sent', ['campaign_id' => $this->ids['newsletter_campaign sent'], 'subscriber_id' => $this->ids['newsletter_subscriber kept']]);
        $this->row('newsletter_erasure', 'older');
        $this->row('mail_newsletter_hold', 'on');

        $this->row('settings', 'live', ['id' => 1, 'default_share_image' => 'not-in-the-set']);
        $this->row('operators', 'live', ['id' => 1]);
        $this->row('legal_revision', 'imprint', ['live' => 1]);
        $this->row('module_state', 'known', ['module_id' => 'contact']);
        $this->row('module_state', 'unknown', ['module_id' => 'project_gone']);
        $this->row('module_settings', 'known', ['module' => 'contact', 'setting_key' => 'retentionDays']);
        $this->row('module_settings', 'unknown', ['module' => 'project_gone', 'setting_key' => 'colour']);

        // Two paths that are one without the person in them.
        foreach (['one' => '/en/profile/name%40example.org', 'two' => '/en/profile/:token', 'plain' => '/en/services'] as $name => $path) {
            $this->row('insights_daily', $name, ['day' => '2031-03-01', 'metric' => 'page', 'bucket' => $path]);
        }
        $this->erasedLater(self::getContainer()->get(FilesystemContactDeletionLedger::class), Uuid::v7()->toRfc4122());
    }

    /** What the seed and a content set wrote, and logs that name persons who were erased after the export. */
    private function newSite(): void
    {
        $this->rebuild();
        $this->newPage = $this->page('page', 'our-services', ['services']);
        $this->page('page', 'taken', []);
        $this->page('post', 'news/hello', [], 'hello');
        $this->group('topics', []);
        $this->row('media_asset', 'summer in the set', ['asset_key' => 'summer', 'folder_id' => null]);
        $this->seeded(function (): void {
            self::db()->update('settings', ['home_page_id' => 'from-the-set', 'default_share_image' => 'summer', 'site_name' => 'Name in the set'], ['id' => 1]);
            $this->row('operators', 'of the set', ['id' => 1]);
            $this->row('mail_account', 'of the environment', ['id' => $this->ids['mail_account live']]);
            $this->row('module_state', 'of the set', ['module_id' => 'contact']);
            $this->row('newsletter_list', 'of the set');
        });
        $this->erasedLater(self::getContainer()->get(FilesystemContactDeletionLedger::class), $this->ids['contact_request erased']);
        $this->erasedLater(self::getContainer()->get(FilesystemNewsletterErasureLedger::class), $this->ids['newsletter_subscriber erased']);
        $this->erasedLater(self::getContainer()->get(FilesystemAccountErasureLedger::class), $this->ids['app_user erased']);
    }

    /** @return string the id of the customer */
    private function customer(string $name, string $email): string
    {
        $customer = $this->row('customer', $name, ['status' => 'active', 'trashed_at' => null, 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'main_person_id' => null]);
        self::db()->update('customer', ['main_person_id' => $this->row('customer_person', $name, ['customer_id' => $customer, 'email' => $email])], ['id' => $customer]);

        return $customer;
    }

    private function oldAddress(string $name, string $account): void
    {
        $this->row('legacy_customer', $name, ['user_id' => $account, 'default_id' => null]);
        $this->row('legacy_customer_address', $name, ['user_id' => $account, 'postal' => '{"name":"Name of ' . $name . '","street":"Street of ' . $name . '"}']);
        self::db()->update('legacy_customer', ['default_id' => $this->ids['legacy_customer_address ' . $name]], ['user_id' => $account]);
    }

    /** @return array<string, string> content of every visible file of these folders */
    private function contents(string ...$folders): array
    {
        $contents = [];

        foreach ($folders as $folder) {
            foreach ((array) glob($this->root . '/' . $folder . '/*') as $file) {
                if (is_file((string) $file)) {
                    $contents[(string) $file] = (string) file_get_contents((string) $file);
                }
            }
        }

        return $contents;
    }

    private function file(string $path): void
    {
        new Filesystem()->dumpFile($this->root . '/' . $path, 'content of ' . $path);
    }

    private function erasedLater(FilesystemAccountErasureLedger|FilesystemContactDeletionLedger|FilesystemNewsletterErasureLedger $log, string $id): void
    {
        $at = new \DateTimeImmutable('2031-03-02 10:00:00');

        if ($log instanceof FilesystemContactDeletionLedger) {
            $log->markCommitted($log->beginDeletion($id, $at));
        } else {
            $log->record($id, $at);
        }
    }

    /** @param array<string, bool|int|string|null> $values */
    private function row(string $table, string $name, array $values = []): string
    {
        \assert('' !== $table);
        $row = self::sample(self::db(), $table, $values);

        return $this->ids[$table . ' ' . $name] = $this->key($table, $row);
    }

    /** @param array<string, bool|int|string|null> $row */
    private function key(string $name, array $row): string
    {
        $table = $this->tables()[$name] ?? null;
        $columns = null !== $table && !$table->helper ? $table->order : match ($name) {
            'customer_number', 'reference:number'            => ['issued'],
            'customer_number_change', 'reference:correction' => ['previous_number'],
            'customer_number_counter'                        => ['singleton'],
            'reference:counter'                              => ['last_value'],
            'legacy_customer'                                => ['user_id'],
            'reference:customer'                             => ['id', 'account'],
            'reference:address'                              => ['owner', 'locale'],
            default                                          => \array_key_exists('id', $row) ? ['id'] : array_keys($row),
        };

        return implode('|', array_map(static fn (string $column): string => (string) $row[$column], $columns));
    }

    /**
     * @param list<string> $tables
     *
     * @return array<string, array<string, array<string, bool|int|string|null>>>
     */
    private function snapshot(array $tables): array
    {
        $all = [];

        foreach ($tables as $table) {
            \assert('' !== $table);
            $types = array_map(static fn (\Doctrine\DBAL\Schema\Column $column): string => $column->getTypeName(), self::columnsOf(self::db(), $table));
            $all[$table] = [];

            foreach (self::db()->fetchAllAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $raw) {
                $row = [];

                foreach ($raw as $column => $value) {
                    $row[$column] = null === $value ? null : match ($types[$column]) {
                        Types::BOOLEAN                                     => (bool) $this->php($value, Types::BOOLEAN),
                        Types::INTEGER, Types::SMALLINT, Types::BIGINT     => (int) $value,
                        Types::DATETIME_MUTABLE, Types::DATETIME_IMMUTABLE => $this->php($value, Types::DATETIME_IMMUTABLE)->format('Y-m-d H:i:s'),
                        default                                            => \is_resource($value) ? (string) stream_get_contents($value) : (string) $value,
                    };
                }
                $all[$table][$this->key($table, $row)] = $row;
            }
        }

        return $all;
    }

    private function php(mixed $value, string $type): mixed
    {
        return Type::getType($type)->convertToPHPValue($value, self::db()->getDatabasePlatform());
    }

    /** @param array<string, bool|string|list<string>> $input */
    private function command(string $name, array $input): string
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find($name));
        self::assertSame(0, $tester->execute($input), $tester->getDisplay());

        return $tester->getDisplay();
    }
}
