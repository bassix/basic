<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountExportBudget;
use App\Core\Identity\Application\ChangeOwnPassword;
use App\Core\Identity\Application\CloseOwnAccount;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\RequestEmailChange;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\MutableClock;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\RateLimiter\RateLimiterFactoryInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class AccountDataTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ADDRESS = 'own-data-canary@example.org';
    private const int PASSWORD_ATTEMPTS = 5;
    private const int MAIL_COUNT = 125;
    private const int MAIL_CLAIM_TIMEOUT = 600;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private Client $client;
    private string $id;
    private MutableClock $clock;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->id = self::staff(self::ADDRESS, profiles: [Profile::Customer]);
        self::signInAs($this->client, $this->id);
    }

    public function testAccountWritesShareOnePrivateBudgetAcrossProfilePreferencesAndAddresses(): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        $factory = self::getContainer()->get('limiter.account_write');
        self::assertInstanceOf(RateLimiterFactoryInterface::class, $factory);
        self::assertTrue($factory->create(hash('sha256', $this->id))->consume(57)->isAccepted());
        $headers = ['Origin' => 'http://localhost'];
        $profile = ['headers' => $headers, 'json' => ['displayName' => 'Profile canary']];
        self::assertSame(200, $this->client->request('PATCH', '/api/me', $profile)->getStatusCode());
        self::assertSame(200, $this->client->request('PATCH', '/api/me', ['headers' => $headers, 'json' => ['locale' => 'pl', 'localeChosen' => true]])->getStatusCode());
        $path = '/api/me/addresses';
        $id = $this->client->request('POST', $path, [
            'headers' => $headers,
            'json'    => ['version' => $this->client->request('GET', $path)->toArray()['version'], 'name' => 'Zoë', 'street' => 'Address canary', 'city' => 'Bath', 'country' => 'GB', 'postalCode' => '01234'],
        ])->toArray()['id'];
        $version = $this->client->request('GET', $path)->toArray()['version'];
        $options = ['headers' => $headers, 'json' => ['version' => $version]];

        foreach ([['PATCH', '/api/me', $profile], ['POST', $path, $options], ['PATCH', $path . '/' . $id, $options], ['POST', $path . '/' . $id . '/default', $options], ['DELETE', $path . '/' . $id, $options]] as [$method, $url, $body]) {
            $response = $this->client->request($method, $url, $body);
            self::assertSame(429, $response->getStatusCode());
            self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
            self::assertJsonStringEqualsJsonString('{"type":"about:blank","title":"Too Many Requests","status":429,"detail":"Too many requests. Please try again later.","code":"rate_limited"}', $response->getContent(false));
        }
        self::signInAs($this->client, self::staff('other-write@example.invalid', profiles: [Profile::Customer]));
        self::assertSame(200, $this->client->request('PATCH', '/api/me', $profile)->getStatusCode());
    }

    public function testAddressOwnershipDefaultsAndPrivacySurviveModuleSwitch(): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        $path = '/api/me/addresses';
        $list = fn (): array => $this->client->request('GET', $path)->toArray();
        $write = fn (string $method, string $suffix, array $data): \Symfony\Contracts\HttpClient\ResponseInterface => $this->client->request($method, $path . $suffix, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $data + ['version' => $list()['version']],
        ]);
        $postal = ['name' => 'Zoë', 'street' => 'Address canary', 'city' => 'Bath', 'country' => 'GB', 'postalCode' => '01234', 'phone' => '+44 (0) 123'];
        self::assertContains('addresses', array_column($this->client->request('GET', '/api/me')->toArray()['accountEntries'], 'id'));
        self::assertSame(50, $list()['max']);
        self::assertSame(0, $list()['total']);
        self::assertSame(422, $write('POST', '', ['country' => 'ZZ'] + $postal)->getStatusCode());
        self::assertSame(403, $this->client->request('POST', $path, ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => $postal + ['version' => '']])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM legacy_customer WHERE user_id = ?', [$this->id]));
        $first = $write('POST', '', $postal)->toArray()['id'];
        self::assertSame(409, $write('POST', '', ['version' => ''] + $postal)->getStatusCode());
        $second = $write('POST', '', ['name' => 'Second'] + $postal)->toArray()['id'];
        $third = $write('POST', '', ['name' => 'Third'] + $postal)->toArray()['id'];
        self::assertSame([$first, $third, $second], array_column($list()['items'], 'id'));
        self::assertSame(200, $write('PATCH', '/' . $first, $postal)->getStatusCode());
        self::assertSame(200, $write('POST', '/' . $third . '/default', [])->getStatusCode());
        self::assertSame($first, $list()['successor']['id']);
        self::assertEquals($list()['items'], $this->client->request('GET', '/api/account/export')->toArray()['customer']['addresses']);
        self::assertSame(204, $write('DELETE', '/' . $third, [])->getStatusCode());
        self::assertSame(204, $write('DELETE', '/' . $second, [])->getStatusCode());
        self::assertTrue($list()['items'][0]['isDefault']);
        self::assertSame(204, $write('DELETE', '/' . $first, [])->getStatusCode());
        self::assertSame(0, $list()['total']);
        self::assertNotSame('', $list()['version']);
        $id = $write('POST', '', $postal)->toArray()['id'];
        $other = self::staff('other-address@example.invalid', profiles: [Profile::Customer]);
        self::signInAs($this->client, $other);
        self::assertSame(0, $list()['total']);
        self::assertSame(404, $write('PATCH', '/' . $id, ['name' => 'Changed'] + $postal)->getStatusCode());
        self::assertSame(404, $write('POST', '/' . $id . '/default', [])->getStatusCode());
        self::assertSame(404, $write('DELETE', '/' . $id, [])->getStatusCode());
        self::assertSame(403, $this->client->request('GET', '/api/admin/customers/' . $this->id . '/addresses')->getStatusCode());
        self::signInAs($this->client, $this->id);
        $response = $this->client->request('GET', $path);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $rows = $response->toArray()['items'];
        $admin = self::staff('address-admin@example.invalid', profiles: [Profile::Admin]);
        self::signInAs($this->client, $admin);
        self::assertSame(404, $this->client->request('GET', $path)->getStatusCode());

        if (ProbeKernel::personRun()) {
            // The person model keeps its own books: a user of today is no customer there (PersonAddressTest).
            self::assertSame(404, $this->client->request('GET', '/api/admin/customers/' . $this->id . '/addresses')->getStatusCode());
        } else {
            // Staff read the same rows on the admin address route of today.
            self::assertSame($rows, $this->client->request('GET', '/api/admin/customers/' . $this->id . '/addresses')->toArray()['items']);
        }
        self::assertSame($this->id, $this->client->request('GET', '/api/admin/users/' . $this->id)->toArray()['id']);
        self::signInAs($this->client, $this->id);
        self::assertSame('Zoë', $rows[0]['name']);
        self::assertTrue($rows[0]['isDefault']);
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertSame(404, $this->client->request('GET', $path)->getStatusCode());
        self::assertEquals($rows, $this->client->request('GET', '/api/account/export')->toArray()['customer']['addresses']);
        self::assertSame(204, $this->close()->getStatusCode());

        foreach (['legacy_customer', 'legacy_customer_address'] as $table) {
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE user_id = ?', [$this->id]));
        }
    }

    public function testExportIsAnOwnDataAllowlistWithNoTokensHashesMailContentOrOtherPersonsData(): void
    {
        $other = self::staff('other-person-canary@example.org');
        $now = $this->clock->now();
        $em = self::getContainer()->get(EntityManagerInterface::class);

        foreach ([self::ADDRESS, 'other-person-canary@example.org'] as $address) {
            $owner = self::ADDRESS === $address ? $this->id : $other;
            $payload = ['request' => ['fields' => ['accountOwnerId' => $owner]]];
            $intent = MailIntent::queue('password-changed', Uuid::v7()->toRfc4122(), 'customer', $address, $payload, $now);
            $em->persist($intent);
        }
        $em->flush();
        self::db()->executeStatement('UPDATE mail_intent SET accepted_at = ?, subject = ?, payload = NULL WHERE address = ?', [
            $now->format('Y-m-d H:i:s'), 'private-subject-token-canary', self::ADDRESS,
        ]);
        $response = $this->client->request('GET', '/api/account/export?id=' . $other . '&email=other-person-canary@example.org');
        self::assertSame(200, $response->getStatusCode());
        $headers = $response->getHeaders();
        self::assertStringContainsString('no-store', $headers['cache-control'][0]);
        self::assertSame('nosniff', $headers['x-content-type-options'][0]);
        self::assertSame('attachment; filename="account.json"', $headers['content-disposition'][0]);
        $data = $response->toArray();
        self::assertSame([
            'email', 'name', 'language', 'profiles', 'createdAt', 'confirmedAt', 'lastSignInAt', 'devices', 'messages', 'comments',
        ], array_keys($data));
        self::assertSame(self::ADDRESS, $data['email']);
        self::assertSame(['Customer'], $data['profiles']);
        self::assertCount(1, $data['devices']);
        self::assertSame(['label', 'createdAt', 'lastUsedAt', 'expiresAt', 'rememberedUntil'], array_keys($data['devices'][0]));
        self::assertSame([['kind' => 'password-changed', 'sentAt' => $now->format(DATE_ATOM)]], $data['messages']);

        foreach ([$this->id, $other, 'other-person-canary', 'hash-of:', 'private-subject-token-canary', 'validator', 'payload'] as $secret) {
            self::assertStringNotContainsString($secret, $response->getContent());
        }
        $this->assertAudit('account_exported', 'success');
    }

    public function testExportFollowsTheMailOwnerAcrossAddressChangesAndExcludesAnEarlierHolder(): void
    {
        $other = self::staff('earlier-holder@example.org');
        $now = $this->clock->now();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $own = MailIntent::queue('password-changed', Uuid::v7()->toRfc4122(), 'customer', 'old-address@example.org', [
            'request' => ['fields' => ['accountOwnerId' => $this->id]],
        ], $now);
        $foreign = MailIntent::queue('invitation', Uuid::v7()->toRfc4122(), 'customer', self::ADDRESS, [
            'request' => ['fields' => ['accountOwnerId' => $other]],
        ], $now);
        $em->persist($own);
        $em->persist($foreign);
        $em->flush();
        self::db()->executeStatement('UPDATE mail_intent SET accepted_at = ?', [$now->format('Y-m-d H:i:s')]);
        $export = $this->client->request('GET', '/api/account/export')->toArray();
        self::assertSame([['kind' => 'password-changed', 'sentAt' => $now->format(DATE_ATOM)]], $export['messages']);
    }

    public function testExportBudgetIsFivePerAccountAndRecoversAfterTheWindow(): void
    {
        for ($count = 0; $count < AccountExportBudget::LIMIT; ++$count) {
            self::assertSame(200, $this->client->request('GET', '/api/account/export')->getStatusCode());
        }
        $limited = $this->client->request('GET', '/api/account/export?another=client');
        self::assertSame(429, $limited->getStatusCode());
        self::assertGreaterThan(0, (int) $limited->getHeaders(false)['retry-after'][0]);
        $this->clock->advance(AccountExportBudget::INTERVAL + 1);
        self::assertSame(200, $this->client->request('GET', '/api/account/export')->getStatusCode());
    }

    public function testRecoveryHistoryUsesBusinessRecordsWithoutContextMarkersAcrossBatches(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $requests = self::getContainer()->get(PasswordResetRequests::class);
        $now = $this->clock->now();
        $other = self::staff('earlier-recovery-holder@example.org');
        $foreign = self::getContainer()->get(Users::class)->byId($other) ?? throw new \LogicException();

        for ($count = 0; $count < self::MAIL_COUNT; ++$count) {
            $record = Uuid::v7()->toRfc4122();
            $requests->add(PasswordResetRequest::issue($record, $this->user(), hash('sha256', $record), $now->modify('+1 hour'), $now));
            $fields = 0 === $count ? ['accountOwnerId' => $this->id] : [];
            $intent = MailIntent::queue('password-reset', $record, 'customer', 'old-recovery-address@example.org', [
                'request' => ['fields' => $fields],
            ], $now);
            $intent->claim('test', $now, self::MAIL_CLAIM_TIMEOUT);
            $intent->accept($now);
            $em->persist($intent);
        }

        foreach (['foreign', 'queued', 'unproven'] as $case) {
            $record = Uuid::v7()->toRfc4122();

            if ('unproven' !== $case) {
                $owner = 'foreign' === $case ? $foreign : $this->user();
                $requests->add(PasswordResetRequest::issue($record, $owner, hash('sha256', $record), $now->modify('+1 hour'), $now));
            }
            $intent = MailIntent::queue('password-reset', $record, 'customer', self::ADDRESS, [], $now);

            if ('queued' !== $case) {
                $intent->claim('test', $now, self::MAIL_CLAIM_TIMEOUT);
                $intent->accept($now);
            }
            $em->persist($intent);
        }
        $em->flush();
        $data = $this->client->request('GET', '/api/account/export')->toArray();
        self::assertCount(self::MAIL_COUNT, $data['messages']);
        self::assertSame(['password-reset'], array_unique(array_column($data['messages'], 'kind')));
        self::assertSame([$now->format(DATE_ATOM)], array_unique(array_column($data['messages'], 'sentAt')));
    }

    public function testExportIncludesTheCompleteAcceptedMailHistoryAcrossBatches(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $now = $this->clock->now();

        for ($count = 0; $count < self::MAIL_COUNT; ++$count) {
            $intent = MailIntent::queue('password-changed', Uuid::v7()->toRfc4122(), 'customer', self::ADDRESS, [
                'request' => ['fields' => ['accountOwnerId' => $this->id]],
            ], $now);
            $em->persist($intent);
        }
        $em->flush();
        self::db()->executeStatement('UPDATE mail_intent SET accepted_at = ?, payload = NULL', [$now->format('Y-m-d H:i:s')]);
        $data = $this->client->request('GET', '/api/account/export')->toArray();
        self::assertCount(self::MAIL_COUNT, $data['messages']);
        self::assertSame(['password-changed'], array_unique(array_column($data['messages'], 'kind')));
    }

    public function testPendingAddressChangesCannotExposeAddressAvailabilityThroughTheExport(): void
    {
        self::staff('taken-export-canary@example.org');

        foreach (['free-export-canary@example.org', 'taken-export-canary@example.org'] as $address) {
            $response = $this->client->request('POST', '/api/me/email', [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => ['newEmail' => $address, 'password' => self::PASSWORD, 'entry' => 'account'],
            ]);
            self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
            self::db()->executeStatement('UPDATE mail_intent SET accepted_at = ?', [$this->clock->now()->format('Y-m-d H:i:s')]);
            $data = $this->client->request('GET', '/api/account/export')->toArray();
            self::assertSame([], $data['messages']);
        }
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(self::ADDRESS, $this->user()->email()->value);
    }

    public function testConfirmedAddressChangeMailIsExportedWithoutItsInternalRecordOrToken(): void
    {
        $now = $this->clock->now();
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::EmailChange, $now);
        $record = Uuid::v7()->toRfc4122();
        $address = 'confirmed-export@example.org';
        $link = Invitation::emailChange(
            $record,
            $this->user(),
            EmailAddress::fromString($address),
            $token->hash,
            $token->expiresAt,
            $now,
            'account',
        );
        self::getContainer()->get(Invitations::class)->add($link);
        $intent = MailIntent::queue('account-email-change', $record, 'customer', $address, [
            'request' => ['fields' => ['accountOwnerId' => $this->id]],
        ], $now);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($intent);
        $em->flush();
        self::db()->executeStatement('UPDATE mail_intent SET accepted_at = ?', [$now->format('Y-m-d H:i:s')]);
        self::getContainer()->get(\App\Core\Identity\Application\ConfirmEmailChange::class)('client', $token->raw, 'account');
        self::signInAs($this->client, $this->id);
        $response = $this->client->request('GET', '/api/account/export');
        self::assertSame([['kind' => 'account-email-change', 'sentAt' => $now->format(DATE_ATOM)]], $response->toArray()['messages']);
        self::assertStringNotContainsString($record, $response->getContent());
        self::assertStringNotContainsString($token->raw, $response->getContent());
    }

    public function testExportIncludesEveryDevicePageAndTheConfirmedDateWithoutIdentifiers(): void
    {
        $now = $this->clock->now();
        $pending = User::registered($this->id, EmailAddress::fromString(self::ADDRESS), null, 'de', $now);
        $token = self::getContainer()->get(LinkTokens::class)->issue(LinkPurpose::Confirm, $now);
        $link = Invitation::issue(Uuid::v7()->toRfc4122(), $pending, $token->hash, $token->expiresAt, null, $now, LinkPurpose::Confirm);
        $link->accept($pending, $now, LinkPurpose::Confirm);
        self::getContainer()->get(Invitations::class)->add($link);
        self::getContainer()->get(EntityManagerInterface::class)->flush();
        $devices = self::getContainer()->get(\App\Core\Identity\Application\SignedInDevices::class);
        $stamp = $now->getTimestamp();

        $additionalDevices = \App\Core\Identity\Application\SignedInDevices::PAGE_SIZE + 1;

        for ($count = 0; $count < $additionalDevices; ++$count) {
            $devices->add(new \App\Core\Identity\Application\SignedInDeviceRecord(
                Uuid::v7()->toRfc4122(),
                $this->id,
                'Export device',
                $stamp,
                $stamp,
                $now->modify('+1 day')->getTimestamp(),
                $this->user()->securityVersion(),
                entry: 'account',
            ));
        }
        $response = $this->client->request('GET', '/api/account/export');
        $data = $response->toArray();
        self::assertSame($now->format(DATE_ATOM), $data['confirmedAt']);
        self::assertCount($additionalDevices + 1, $data['devices']);
        self::assertStringNotContainsString($link->id, $response->getContent());
        self::assertStringNotContainsString($token->raw, $response->getContent());
    }

    public function testClosingKeepsTheAccountAndHistoryEndsAllDevicesAndLinksAndRestoresTheOldPassword(): void
    {
        $user = $this->user();
        $hash = $user->passwordHash();
        $now = $this->clock->now();
        $tokens = self::getContainer()->get(LinkTokens::class);
        $email = $tokens->issue(LinkPurpose::EmailChange, $now);
        $reset = $tokens->issue(LinkPurpose::Reset, $now);
        self::getContainer()->get(Invitations::class)->add(Invitation::emailChange(
            Uuid::v7()->toRfc4122(),
            $user,
            EmailAddress::fromString('next@example.org'),
            $email->hash,
            $email->expiresAt,
            $now,
            'account',
        ));
        self::getContainer()->get(PasswordResetRequests::class)->add(PasswordResetRequest::issue(
            Uuid::v7()->toRfc4122(),
            $user,
            $reset->hash,
            $reset->expiresAt,
            $now,
            'account',
        ));
        self::getContainer()->get(EntityManagerInterface::class)->flush();
        $other = $this->secondSession('account');
        self::assertSame(204, $this->close()->getStatusCode());
        $this->assertAudit('account_closed', 'success');
        $closed = $this->user();
        self::assertSame(UserStatus::Trash, $closed->status());
        self::assertSame(UserStatus::Active, $closed->restorationStatus());
        self::assertSame($hash, $closed->passwordHash());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NOT NULL'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request WHERE used_at IS NOT NULL'));
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode());
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-closed']);
        self::assertInstanceOf(MailIntent::class, $intent);
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
        $text = StreamContents::read($mail->getTextBody() ?? '');
        self::assertStringContainsString('geschlossen', $text);
        self::assertStringContainsString($now->format('d.m.Y'), $text);
        $admin = self::staff('restorer@example.org');
        self::getContainer()->get(\App\Core\Identity\Application\CustomerActions::class)->run(
            $admin,
            $this->id,
            'restore',
            ['version' => $closed->version()],
        );
        self::assertSame(UserStatus::Active, $this->user()->status());
        self::assertSame($hash, $this->user()->passwordHash());
        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));

        foreach (['email' => $email->raw, 'reset' => $reset->raw] as $kind => $token) {
            try {
                if ('email' === $kind) {
                    self::getContainer()->get(\App\Core\Identity\Application\ConfirmEmailChange::class)('client', $token, 'account');
                } else {
                    self::getContainer()->get(\App\Core\Identity\Application\ResetPassword::class)(
                        'client',
                        $token,
                        'a replacement password',
                        'account',
                    );
                }
                self::fail('Restoring an account must not revive its pre-close links.');
            } catch (\App\Core\Shared\Application\Rejected $rejection) {
                self::assertSame(\App\Core\Shared\Application\Rejection::LinkInvalid, $rejection->reason);
                self::assertSame($hash, $this->user()->passwordHash());
                self::assertSame(self::ADDRESS, $this->user()->email()->value);
                self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            }
        }
    }

    public function testMixedLastAdministratorKeepsStaffSessionAndProfilesButEndsCustomerDevices(): void
    {
        $user = $this->user();
        $user->assign([Profile::Admin, Profile::Customer]);
        self::getContainer()->get(Users::class)->save($user);
        self::signInAs($this->client, $this->id);
        $admin = $this->secondSession('admin');
        $account = $this->secondSession('account');
        $version = $this->user()->securityVersion();
        self::assertSame(204, $this->close()->getStatusCode());
        self::assertSame([Profile::Admin], $this->user()->profiles());
        self::assertSame(UserStatus::Active, $this->user()->status());
        self::assertSame($version, $this->user()->securityVersion());
        self::assertSame(200, $admin->request('GET', '/api/me')->getStatusCode());
        self::assertSame(401, $account->request('GET', '/api/me')->getStatusCode());
        self::assertSame(['admin'], self::db()->fetchFirstColumn('SELECT entry FROM remember_device WHERE user_id = ?', [$this->id]));
    }

    #[DataProvider('formalCloseNotices')]
    public function testCloseNoticesAddressThePersonFormallyInBothFormats(
        string $locale,
        string $accountText,
        string $staffText,
        string $accountSubject,
        string $staffSubject,
    ): void {
        foreach ([false, true] as $staff) {
            $profiles = $staff ? [Profile::Admin, Profile::Customer] : [Profile::Customer];
            $address = $locale . ($staff ? '-staff' : '-customer') . '@example.org';
            $id = self::staff($address, profiles: $profiles);
            $user = self::getContainer()->get(Users::class)->byId($id) ?? throw new \LogicException();
            $user->speak($locale);
            self::getContainer()->get(Users::class)->save($user);
            self::getContainer()->get(CloseOwnAccount::class)($id, self::PASSWORD, 'client', 'account', $user->securityVersion());
            $em = self::getContainer()->get(EntityManagerInterface::class);
            $intent = $em->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-closed', 'accountOwnerId' => $id]);
            self::assertInstanceOf(MailIntent::class, $intent);
            $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
            $subject = $staff ? $staffSubject : $accountSubject;
            self::assertStringStartsWith($subject . ' – ', $mail->getSubject() ?? '');
            self::assertStringContainsString($subject, StreamContents::read($mail->getHtmlBody() ?? ''));

            foreach ([$mail->getTextBody(), $mail->getHtmlBody()] as $body) {
                $rendered = StreamContents::read($body ?? '');
                self::assertStringContainsString($staff ? $staffText : $accountText, $rendered);

                if (!$staff) {
                    self::assertStringContainsString($this->clock->now()->format('d.m.Y'), $rendered);
                }
            }
        }
    }

    /** @return iterable<string, array{string, string, string, string, string}> */
    public static function formalCloseNotices(): iterable
    {
        yield 'English' => [
            'en',
            'Your account at',
            'Your customer access has ended. Your access to the administration stays.',
            'Your account was closed',
            'Your customer access has ended',
        ];

        yield 'German' => [
            'de',
            'Ihr Konto bei',
            'Ihr Kundenzugang wurde beendet. Ihr Zugang zur Administration bleibt bestehen.',
            'Ihr Konto wurde geschlossen',
            'Ihr Kundenzugang wurde beendet',
        ];

        yield 'French' => [
            'fr',
            'Votre compte sur',
            'Votre accès client a pris fin. Votre accès à l’administration est conservé.',
            'Votre compte a été fermé',
            'Votre accès client a pris fin',
        ];

        yield 'Dutch' => [
            'nl',
            'Uw account bij',
            'Uw klanttoegang is beëindigd. Uw toegang tot het beheer blijft behouden.',
            'Uw account is gesloten',
            'Uw klanttoegang is beëindigd',
        ];

        yield 'Spanish' => [
            'es',
            'Su cuenta en',
            'Su acceso de cliente ha finalizado. Su acceso a la administración se mantiene.',
            'Su cuenta se ha cerrado',
            'Su acceso de cliente ha finalizado',
        ];

        yield 'Italian' => [
            'it',
            'Il Suo account su',
            'Il Suo accesso cliente è terminato. Il Suo accesso all’amministrazione rimane.',
            'Il Suo account è stato chiuso',
            'Il Suo accesso cliente è terminato',
        ];

        yield 'Polish' => [
            'pl',
            'Państwa konto w',
            'Państwa dostęp klienta został zakończony. Dostęp do administracji pozostaje.',
            'Państwa konto zostało zamknięte',
            'Państwa dostęp klienta został zakończony',
        ];
    }

    public function testWrongPasswordAndUnknownMembersWriteNothingAndPasswordFailuresSpendTheEntryBudget(): void
    {
        self::assertSame(422, $this->close(['password' => self::PASSWORD, 'id' => $this->id])->getStatusCode());

        for ($count = 0; $count < self::PASSWORD_ATTEMPTS; ++$count) {
            self::assertSame(422, $this->close(['password' => 'wrong password'])->getStatusCode());
        }
        self::assertSame(429, $this->close()->getStatusCode());
        self::assertSame(UserStatus::Active, $this->user()->status());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
        $this->assertAudit('account_closed', 'failure');
    }

    public function testStaffRetainOwnEmailChangesAfterCustomerProfileCloses(): void
    {
        $user = $this->user();
        $user->assign([Profile::Admin, Profile::Customer]);
        self::getContainer()->get(Users::class)->save($user);
        self::signInAs($this->client, $this->id);
        $version = $user->securityVersion();
        self::getContainer()->get(CloseOwnAccount::class)($this->id, self::PASSWORD, 'client', 'admin', $version);

        self::getContainer()->get(RequestEmailChange::class)(
            $this->id,
            'staff-change@example.org',
            self::PASSWORD,
            'client',
            'admin',
            'account',
            $version,
        );
        self::assertSame([Profile::Admin], $this->user()->profiles());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(['account-closed', 'account-email-change'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent ORDER BY occasion'));
        $me = $this->client->request('GET', '/api/me')->toArray();
        self::assertSame(self::ADDRESS, $me['email']);
        self::assertTrue($me['emailChangePending']);
        self::assertNotContains('account.close', $me['permissions']);
    }

    public function testCustomerCannotRequestAnAdminEmailChange(): void
    {
        try {
            self::getContainer()->get(RequestEmailChange::class)(
                $this->id,
                'forbidden@example.org',
                self::PASSWORD,
                'client',
                'account',
                'admin',
                $this->user()->securityVersion(),
            );
            self::fail('Address changes must recheck the requested entry under the account lock.');
        } catch (\Symfony\Component\Security\Core\Exception\AccessDeniedException) {
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        }
    }

    public function testCloseOwnAccountWithoutCustomers(): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertSame(204, $this->close()->getStatusCode());
        self::assertSame(UserStatus::Trash, $this->user()->status());
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
    }

    public function testOwnExportAndClosureKeepSeparatePermissionsWithoutCustomers(): void
    {
        self::assertSame(403, $this->client->request('POST', '/api/account/close', [
            'headers' => ['Origin' => 'https://foreign.example'], 'json' => ['password' => self::PASSWORD],
        ])->getStatusCode());
        $staff = self::staff('staff-only@example.org');
        self::signInAs($this->client, $staff);
        self::assertSame(200, $this->client->request('GET', '/api/account/export')->getStatusCode());
        self::assertSame(403, $this->close()->getStatusCode());
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $this->client->request('GET', '/api/account/export')->getStatusCode());
        self::assertSame(401, $this->close()->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertSame(401, $this->client->request('GET', '/api/account/export')->getStatusCode());
        self::assertSame(401, $this->close()->getStatusCode());
        self::assertSame(UserStatus::Active, $this->user()->status());
    }

    public function testUnavailableExportLimiterFailsClosed(): void
    {
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage());
        self::assertSame(503, $this->client->request('GET', '/api/account/export')->getStatusCode());
        self::assertSame(503, $this->close()->getStatusCode());
        self::assertSame(UserStatus::Active, $this->user()->status());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testStalePasswordChangeEmailChangeAndSecondCloseCannotMutateTheClosedAccount(): void
    {
        $version = $this->user()->securityVersion();
        self::assertSame(204, $this->close()->getStatusCode());

        foreach (['password', 'email', 'close'] as $action) {
            try {
                match ($action) {
                    'password' => self::getContainer()->get(ChangeOwnPassword::class)(
                        $this->id,
                        self::PASSWORD,
                        'another safe password',
                        'client',
                        'account',
                        $version,
                    ),
                    'email' => self::getContainer()->get(RequestEmailChange::class)(
                        $this->id,
                        'after-close@example.org',
                        self::PASSWORD,
                        'client',
                        'account',
                        version: $version,
                    ),
                    default => self::getContainer()->get(CloseOwnAccount::class)($this->id, self::PASSWORD, 'client', 'account', $version),
                };
                self::fail('A closed account accepted an action.');
            } catch (AuthenticationCredentialsNotFoundException) {
                self::assertSame(UserStatus::Trash, $this->user()->status());
            }
        }
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testSignInThatWaitedForTheAccountLockCannotReviveAClosedAccount(): void
    {
        $container = self::getContainer();
        $close = $container->get(CloseOwnAccount::class);
        $version = $this->user()->securityVersion();
        $store = new \App\Tests\Support\InterferingLockStore('user-' . $this->id, function () use ($close, $version): void {
            $close($this->id, self::PASSWORD, 'client', 'account', $version);
        });
        $signIn = new \App\Core\Identity\Application\SignIn(
            $container->get(Users::class),
            $container->get(PasswordHasher::class),
            $container->get(\App\Core\Identity\Application\PermissionCatalog::class),
            $this->clock,
            new \Symfony\Component\Lock\LockFactory($store),
        );

        try {
            $signIn(self::ADDRESS, self::PASSWORD, 'account.access');
            self::fail('A sign-in waiting behind close must be refused.');
        } catch (\App\Core\Identity\Application\SignInFailed $failure) {
            self::assertSame('inactive', $failure->reason);
            self::assertSame(UserStatus::Trash, $this->user()->status());
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
            self::assertSame(1, $store->acquired);
        }
    }

    public function testACloseRechecksTheSessionRevisionAfterAnotherPasswordChangeWinsTheLock(): void
    {
        $container = self::getContainer();
        $version = $this->user()->securityVersion();
        $change = $container->get(ChangeOwnPassword::class);
        $store = new \App\Tests\Support\InterferingLockStore('user-' . $this->id, function () use ($change): void {
            $change($this->id, self::PASSWORD, 'winning password', 'client', 'account');
        });
        $close = new CloseOwnAccount(
            $container->get(\App\Core\Identity\Application\LiveOwnAccount::class),
            $container->get(\App\Core\Identity\Application\VerifyAccountPassword::class),
            $container->get(\App\Core\Identity\Application\SaveAccessChange::class),
            $container->get(Users::class),
            $container->get(\App\Core\Identity\Application\SignedInDevices::class),
            $container->get(Invitations::class),
            $container->get(PasswordResetRequests::class),
            $container->get(\App\Core\Identity\Application\StaffMails::class),
            $container->get(\App\Core\Identity\Application\MailAdmission::class),
            $container->get(\App\Core\Shared\Application\Transaction::class),
            $this->clock,
            new \Symfony\Component\Lock\LockFactory($store),
            $container->get('monolog.logger.security'),
            $container->get(\App\Core\Identity\Application\AccountRecordSet::class),
        );

        try {
            $close($this->id, self::PASSWORD, 'client', 'account', $version);
            self::fail('A close waiting behind a password change must be refused.');
        } catch (AuthenticationCredentialsNotFoundException) {
            self::assertSame(UserStatus::Active, $this->user()->status());
            self::assertSame('hash-of:winning password', $this->user()->passwordHash());
            self::assertSame(['password-changed'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
            self::assertSame(1, $store->acquired);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    /** @param array<string, mixed>|null $body */
    private function close(?array $body = null): \Symfony\Contracts\HttpClient\ResponseInterface
    {
        return $this->client->request('POST', '/api/account/close', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body ?? ['password' => self::PASSWORD],
        ]);
    }

    private function user(): User
    {
        return self::getContainer()->get(Users::class)->byId($this->id) ?? throw new \LogicException();
    }

    private function secondSession(string $entry): Client
    {
        $browser = new \Symfony\Bundle\FrameworkBundle\KernelBrowser(self::$kernel ?? throw new \LogicException());
        $client = new Client($browser, ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $purpose = 'account' === $entry ? 'account-login' : 'login';
        $form = self::getContainer()->get(\App\Core\Shared\Application\FormTokens::class)->issue($purpose);
        self::assertSame(200, $client->request('POST', '/api/login', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['email' => self::ADDRESS, 'password' => self::PASSWORD, 'hp' => ''] + get_object_vars($form),
        ])->getStatusCode());

        return $client;
    }

    private function assertAudit(string $event, string $result): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => ($record->context['event'] ?? '') === $event);
        $record = array_last($records);
        self::assertNotNull($record);
        self::assertSame(['event' => $event, 'result' => $result, 'userId' => $this->id, 'actorId' => $this->id], $record->context);
    }
}
