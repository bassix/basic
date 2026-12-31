<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\Person\ConfirmedExport;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ExportCustomer;
use App\Core\Customers\Application\Person\ExportScope;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff type the address of a person, and a typing error gives the record to a stranger (#2860; plan 31, R-31-132). Whatever way
 * the address came in and whatever way leads to an account, the mailbox reads nothing of who was there before. The one who
 * stays at their address, or moves by a proven link, loses nothing.
 */
#[Group('critical')]
final class NewHolderTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use SampleRows;
    use StaffAccounts;

    private const string FORMER = 'carla@example.org';

    private const string STRANGER = 'stranger@example.net';

    private const string OFFICE = 'office@example.com';

    /** Everything the former holder entered carries one of these. */
    private const string MOBILE = '0170 555 0123';
    private const string CANARY = '/canary|DE123456789|' . self::MOBILE . '|01705550123|0170 ?1234567/i';

    private const string BEFORE = '2031-03-01 08:00:00';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private string $operator;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->set(AccountErasureLedger::class, new AccountErasureRecorder());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('open');
        $this->operator = self::staff('operator@example.org');
    }

    public function testThePhoneCanaryDistinguishesAContactFromAnIdentifier(): void
    {
        self::assertDoesNotMatchRegularExpression(self::CANARY, '{"id":"019abcde-1234-7000-8000-8801709de06a","revision":170}');
        self::assertMatchesRegularExpression(self::CANARY, '{"value":"0170 555 0123"}');
        self::assertMatchesRegularExpression(self::CANARY, '{"value":"01705550123"}');
    }

    public function testThePhoneCanaryDistinguishesContactDataFromRandomIds(): void
    {
        self::assertDoesNotMatchRegularExpression(self::CANARY, '{"id":"01a2be40-a55c-74d4-b453-79e2f0170ad6"}');
        self::assertMatchesRegularExpression(self::CANARY, '{"value":"0170 1234567"}');
        self::assertMatchesRegularExpression(self::CANARY, '{"value":"01701234567"}');
    }

    /** @return iterable<string, array{bool, string, string, string}> company, what happened to the former person, the address staff give, the way to the account */
    public static function waysIn(): iterable
    {
        foreach (['registration', 'invitation'] as $account) {
            foreach (['a company, a new person' => [true, 'removed'], 'a company, a corrected address' => [true, 'closed'], 'a company, a corrected address of an open invitation' => [true, 'invited'], 'a private customer from the import, a corrected address' => [false, 'imported']] as $name => [$company, $before]) {
                yield $name . ', ' . $account => [$company, $before, self::STRANGER, $account];

                yield $name . ' from a contact detail, ' . $account => [$company, $before, self::OFFICE, $account];
            }
        }
    }

    #[DataProvider('waysIn')]
    public function testTheMailboxReadsNothingOfTheFormerHolder(bool $company, string $before, string $address, string $account): void
    {
        $former = $this->former($company);

        if ('imported' === $before) {
            self::db()->delete('customer_account', ['id' => $former['account']]);
        } elseif ('removed' !== $before) {
            $this->signIn(self::FORMER);
            self::assertSame(204, $this->own('POST', 'close', ['password' => self::CUSTOMER_PASSWORD])->getStatusCode());

            if ('invited' === $before) {
                self::signInAs($this->client, $this->operator);
                self::assertSame(200, self::staffPost($this->client, $former['customer'] . '/persons/' . $former['person'] . '/invite', ['version' => $this->revision($former['customer'])])->getStatusCode());
            }
        } else {
            self::assertSame(204, $this->byStaff('DELETE', $former['customer'] . '/persons/' . $former['person'], ['version' => $this->revision($former['customer'])])->getStatusCode());
        }
        // Somebody registered with the address before staff gave it to the person; that was not for this record.
        self::registrationOf($address, 'expired', self::BEFORE, firstName: 'Canary');
        $this->clock->advance(3600);
        $revision = $this->revision($former['customer']);
        $given = $this->byStaff('PATCH', $former['customer'], ['version' => $revision, 'mainPerson' => ['email' => $address]])->toArray();
        self::assertSame($revision + 1, $given['version'], 'One change, one revision.');
        self::assertSame(['staff', null, 'staff', null], [$given['source'], $given['sharedAt'], $given['mainPerson']['profileSource'], $given['mainPerson']['sharedAt']], 'Staff see that it is hidden.');
        $person = $given['mainPerson']['id'];
        $this->clock->advance(3600);

        $confirm = !$company && 'registration' === $account;

        if ('registration' === $account) {
            self::assertSame(202, self::customerRegister($this->client, $address)->getStatusCode());

            if ($company) {
                self::assertSame([], self::mailsOf('account-confirm'));
                self::assertSame([], array_filter(self::mailsOf('account-invitation'), static fn (MailIntent $mail): bool => $address === $mail->address));
                self::assertSame($given['version'], $this->revision($former['customer']));
                self::assertSame([$address], self::db()->fetchFirstColumn("SELECT address FROM mail_intent WHERE occasion = 'account-closed' AND address = ?", [$address]));
            }
        }

        if (!$confirm) {
            self::signInAs($this->client, $this->operator);
            self::assertSame('invited' === $before ? 202 : 200, self::staffPost($this->client, $former['customer'] . '/persons/' . $person . '/invite' . ('invited' === $before ? '/resend' : ''), ['version' => $given['version']])->getStatusCode());
        }
        $mails = array_values(array_filter(self::mailsOf($confirm ? 'account-confirm' : 'account-invitation'), static fn (MailIntent $mail): bool => $address === $mail->address));
        self::assertCount(1, $mails);
        self::assertSame(204, ($confirm ? self::customerConfirm($this->client, self::tokenOf($mails[0])) : self::invitationAccept($this->client, self::tokenOf($mails[0])))->getStatusCode());
        self::assertSame($person, self::db()->fetchOne('SELECT p.id FROM customer_person p JOIN customer_account a ON a.person_id = p.id WHERE p.email = ?', [$address]), 'The account belongs to the person staff gave the address.');
        self::db()->executeStatement('UPDATE mail_intent SET accepted_at = created_at');
        $this->signIn($address, self::NEW_CUSTOMER_PASSWORD);
        $answers = $this->answers();
        self::assertDoesNotMatchRegularExpression(self::CANARY, implode('', $answers));
        self::assertDoesNotMatchRegularExpression(self::CANARY, implode('', self::db()->fetchFirstColumn('SELECT payload FROM mail_intent WHERE address = ?', [$address])), 'The mail says no more than the page.');
        $export = json_decode($answers['export'], true, 32, \JSON_THROW_ON_ERROR);
        self::assertSame([['kind' => 'person', 'companyName' => null, 'vatId' => null], [], [], []], [$export['customer'], $export['persons'][0]['contacts'], $export['persons'][0]['comments'], [...$export['contacts'], ...$export['addresses']]]);

        self::assertCount($confirm ? 0 : 1, $export['persons'][0]['account']['messages'], 'The invitation to the former address is not theirs.');

        // What comes from now on is theirs, and staff still have everything.
        $this->comment($person, 'Of their own', $this->clock->now()->format('Y-m-d H:i:s'));
        $this->clock->advance(3600);
        self::assertSame(['Of their own'], array_column(json_decode($this->answers()['export'], true, 32, \JSON_THROW_ON_ERROR)['persons'][0]['comments'], 'text'));
        $snapshot = self::getContainer()->get(ExportCustomer::class)->ofCustomer(new CustomerId($former['customer']), 'operator', static fn (): null => null, new ConfirmedExport($this->revision($former['customer']), $company ? ExportScope::Company : ExportScope::Person));
        ob_start();

        try {
            $snapshot->send();
            $staff = (string) ob_get_contents();
        } finally {
            ob_end_clean();
        }
        // The file of a private customer is handed to whoever asked, so it follows the same rule and says that something is missing (#3050).
        self::assertSame([$company, $company && 'removed' !== $before], [str_contains($staff, 'Canary Street 7'), str_contains($staff, 'Canary comment')], 'The comment goes with the person and with nobody else.');
        self::assertSame(!$company, isset(json_decode($staff, true, 32, \JSON_THROW_ON_ERROR)['leftOut']));
        self::signInAs($this->client, $this->operator);
        self::assertStringContainsString('Canary Street 7', $this->client->request('GET', '/api/admin/customers/' . $former['customer'] . '/addresses')->getContent());

        // Staff look at it and show it.
        $shared = $this->byStaff('POST', $former['customer'] . '/share', ['revision' => $this->revision($former['customer']), 'personIds' => 'removed' === $before ? [] : [$person], 'company' => true, 'contactIds' => [], 'addressIds' => array_map(strval(...), self::db()->fetchFirstColumn('SELECT id FROM customer_address'))]);
        self::assertSame(200, $shared->getStatusCode());
        $answers = $this->answers();
        self::assertStringContainsString('Canary Street 7', $answers['addresses']);
        self::assertSame($company, str_contains($answers['me'], 'Canary Ltd'));
        self::assertStringNotContainsString('Canary comment', $answers['export'], 'Nobody shares what somebody else wrote.');
    }

    #[TestWith(['closed'], 'closed and invited again after a refused registration')]
    #[TestWith(['imported'], 'came with the import and registers')]
    #[TestWith(['named'], 'staff change the name')]
    #[TestWith(['moved'], 'moved by a proven link')]
    public function testWhoeverStaysTheHolderKeepsEverything(string $what): void
    {
        $former = $this->former('imported' !== $what);
        $address = self::FORMER;
        $password = self::CUSTOMER_PASSWORD;

        if ('named' === $what) {
            self::assertSame(200, $this->byStaff('PATCH', $former['customer'], ['version' => 1, 'mainPerson' => ['firstName' => 'Other']])->getStatusCode());
        } elseif ('moved' === $what) {
            $address = 'carla.new@example.org';
            self::assertTrue(self::getContainer()->get(Transaction::class)->runWriting(fn (): bool => self::getContainer()->get(OwnProfile::class)->moveTo(new PersonId($former['person']), $address)));
        } else {
            if ('closed' === $what) {
                $this->signIn(self::FORMER);
                self::assertSame(204, $this->own('POST', 'close', ['password' => self::CUSTOMER_PASSWORD])->getStatusCode());
            } else {
                self::db()->delete('customer_account', ['id' => $former['account']]);
                self::db()->update('customer_person', ['verified_at' => null], ['id' => $former['person']]);
            }
            self::assertSame(202, self::customerRegister($this->client, self::FORMER)->getStatusCode());

            if ('closed' === $what) {
                self::assertSame([], self::mailsOf('account-confirm'));
                self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM customer_account'));
                self::signInAs($this->client, $this->operator);
                self::assertSame(200, self::staffPost($this->client, $former['customer'] . '/persons/' . $former['person'] . '/invite', ['version' => $this->revision($former['customer'])])->getStatusCode());
                self::assertSame(204, self::invitationAccept($this->client, self::tokenOf(self::mailsOf('account-invitation')[0]))->getStatusCode());
            } else {
                self::assertSame(204, self::customerConfirm($this->client, self::tokenOf(self::mailsOf('account-confirm')[0]))->getStatusCode());
            }
            $password = self::NEW_CUSTOMER_PASSWORD;
        }
        self::assertNull(self::db()->fetchOne('SELECT held_since FROM customer_person WHERE id = ?', [$former['person']]));
        $this->signIn($address, $password);
        $answers = $this->answers();
        self::assertStringContainsString('Canary Street 7', $answers['addresses']);
        self::assertStringContainsString('Canary comment', $answers['export']);
        self::assertStringContainsString(self::MOBILE, $answers['export']);
        self::assertStringContainsString('Canary mobile', $answers['export']);
        self::assertSame('imported' !== $what, str_contains($answers['me'], 'Canary Ltd'));
        self::assertSame('named' !== $what, str_contains($answers['me'], 'CarlaCanary'), 'A name staff typed is hidden as before.');
    }

    /**
     * Only who can sign in would lose sight of the customer. What belongs to the person is hidden in every case.
     *
     * @param 'active'|'invited'|'deactivated'|null $state
     */
    #[TestWith(['active', true])]
    #[TestWith(['invited', false])]
    #[TestWith(['deactivated', false])]
    #[TestWith([null, false])]
    public function testAColleagueWithAnActiveAccountLosesNothing(?string $state, bool $stays): void
    {
        $former = $this->former(true);
        $colleague = self::personBeside($former['customer'], 'bruno@example.org', $state);
        $address = self::sample(self::db(), 'customer_address', ['customer_id' => $former['customer'], 'source' => 'staff', 'shared_at' => self::BEFORE, 'created_at' => self::BEFORE, 'postal' => $this->postal('Shared', 'Shared Street 1')]);
        self::db()->delete('customer_account', ['id' => $former['account']]);
        $answers = function () use ($state): array {
            if ('active' !== $state) {
                return [];
            }
            $this->signIn('bruno@example.org');

            return $this->answers();
        };
        $seen = $answers();
        self::assertSame('active' === $state, str_contains(implode('', $seen), 'Shared Street 1'));
        self::assertSame(200, $this->byStaff('PATCH', $former['customer'], ['version' => 1, 'mainPerson' => ['email' => self::STRANGER]])->getStatusCode());
        self::assertSame($seen, $answers(), 'Byte for byte.');
        $hidden = ['staff', null];
        $of = static fn (string $table, string $source, string $where, string $id): array|false => self::db()->fetchNumeric('SELECT ' . $source . ', shared_at FROM ' . $table . ' WHERE ' . $where . ' = ?', [$id]);
        self::assertSame([$hidden, $hidden], [$of('customer_person', 'profile_source', 'id', $former['person']), $of('customer_contact', 'source', 'person_id', $former['person'])]);
        self::assertSame($stays ? ['customer', null] : $hidden, $of('customer', 'source', 'id', $former['customer']));
        self::assertSame($stays, null !== self::db()->fetchOne('SELECT shared_at FROM customer_address WHERE id = ?', [$address['id']]));
        self::assertSame($stays ? 'customer' : 'staff', self::db()->fetchOne('SELECT source FROM customer_contact WHERE person_id IS NULL'));
        self::assertSame([null], self::db()->fetchFirstColumn('SELECT held_since FROM customer_person WHERE id = ?', [$colleague['person']]));
    }

    /** A stranger closes "their" account with one click; the book of the real customer must survive that. */
    public function testClosingErasesNothingOfTheFormerHolder(): void
    {
        $former = $this->former(false);
        self::db()->delete('customer_account', ['id' => $former['account']]);
        $old = (string) self::db()->fetchOne('SELECT id FROM customer_address');
        self::assertSame(200, $this->byStaff('PATCH', $former['customer'], ['version' => 1, 'mainPerson' => ['email' => self::STRANGER]])->getStatusCode());
        $this->clock->advance(3600);
        self::customerRegister($this->client, self::STRANGER);
        self::customerConfirm($this->client, self::tokenOf(self::mailsOf('account-confirm')[0]));
        $this->signIn(self::STRANGER, self::NEW_CUSTOMER_PASSWORD);
        $version = $this->own('GET', 'addresses')->toArray()['version'];
        self::assertSame(201, $this->own('POST', 'addresses', ['version' => $version, 'lastName' => 'Stranger', 'street' => 'Own Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'])->getStatusCode());
        // Their first address is the default for both; staff put the old one back for the bills.
        self::db()->update('customer', ['default_billing_address_id' => $old], ['id' => $former['customer']]);

        self::assertSame(204, $this->own('POST', 'close', ['password' => self::NEW_CUSTOMER_PASSWORD])->getStatusCode());
        self::assertSame([$old], self::db()->fetchFirstColumn('SELECT id FROM customer_address'));
        self::assertSame(['trash', $old, null], self::db()->fetchNumeric('SELECT status, default_billing_address_id, default_shipping_address_id FROM customer'));
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_contact'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @return array{customer: string, person: string, account: ?string} somebody who entered everything a customer can */
    private function former(bool $company): array
    {
        $former = self::customerWith(self::FORMER, firstName: 'CarlaCanary', lastName: 'Canary');
        self::db()->update('customer_person', ['profile_source' => 'customer', 'shared_at' => null, 'verified_at' => self::BEFORE], ['id' => $former['person']]);
        self::db()->update('customer', ['source' => 'customer', 'shared_at' => null] + ($company ? ['kind' => 'company', 'company_name' => 'Canary Ltd', 'vat_id' => 'DE123456789'] : []), ['id' => $former['customer']]);
        $entered = ['customer_id' => $former['customer'], 'source' => 'customer', 'shared_at' => null, 'created_at' => self::BEFORE];
        self::sample(self::db(), 'customer_address', $entered + ['postal' => $this->postal('Canary', 'Canary Street 7')]);
        self::sample(self::db(), 'customer_contact', $entered + ['person_id' => $former['person'], 'kind' => 'mobile', 'value' => self::MOBILE, 'label' => 'Canary mobile']);
        self::sample(self::db(), 'customer_contact', $entered + ['person_id' => null, 'kind' => 'email', 'value' => self::OFFICE, 'label' => 'Canary office']);
        $this->comment($former['person'], 'Canary comment', self::BEFORE);

        return $former;
    }

    private function postal(string $name, string $street): string
    {
        return json_encode(['firstName' => null, 'lastName' => $name, 'company' => null, 'street' => $street, 'line2' => null, 'postalCode' => '41542', 'city' => 'Dormagen', 'region' => null, 'country' => 'DE', 'phone' => null], \JSON_THROW_ON_ERROR);
    }

    private function comment(string $person, string $text, string $at): void
    {
        self::sample(self::db(), 'post_comment', ['account_id' => $person, 'author_kind' => 'customer', 'author_name' => 'Of their own' === $text ? 'Stranger' : 'Canary', 'message' => $text, 'status' => 'approved', 'parent_id' => null, 'locale' => 'en', 'created_at' => $at]);
    }

    private function signIn(string $email, string $password = self::CUSTOMER_PASSWORD): void
    {
        self::assertSame(200, self::customerSignIn($this->client, $email, $password)->getStatusCode());
    }

    /** @return array{me: string, addresses: string, export: string} the complete answers */
    private function answers(): array
    {
        self::db()->executeStatement('DELETE FROM rate_limit_states');

        return ['me' => $this->own('GET', 'me')->getContent(), 'addresses' => $this->own('GET', 'addresses')->getContent(), 'export' => $this->own('GET', 'export')->getContent()];
    }

    /** @param array<string, mixed>|null $body */
    private function own(string $method, string $path, ?array $body = null): ResponseInterface
    {
        return $this->client->request($method, '/api/customer/' . $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json']] + (null === $body ? [] : ['body' => json_encode($body, \JSON_THROW_ON_ERROR)]));
    }

    /** @param array<string, mixed> $body */
    private function byStaff(string $method, string $path, array $body): ResponseInterface
    {
        self::signInAs($this->client, $this->operator);

        return $this->client->request($method, '/api/admin/customers/' . $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function revision(string $customer): int
    {
        return (int) self::db()->fetchOne('SELECT revision FROM customer WHERE id = ?', [$customer]);
    }
}
