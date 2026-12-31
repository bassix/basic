<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Identity\Infrastructure\Scheduler\TrashPendingRegistrationsTask;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\GetOperatorMailFooter;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\PublicContacts;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MutableClock;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StreamContents;
use App\Tests\Support\SwitchableTransportFactory;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class CustomerRegistrationTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private ?Client $client = null;
    private ?MutableClock $clock = null;
    private ?SpyPasswordHasher $hasher = null;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->clock = new MutableClock();
        $this->hasher = new SpyPasswordHasher();
        self::getContainer()->set(Clock::class, $this->clock);
        self::getContainer()->set(PasswordHasher::class, $this->hasher);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->mode('open');
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        $this->client = null;
        $this->clock = null;
        $this->hasher = null;
        LeakedPasswordStub::reset();
        parent::tearDown();
        gc_collect_cycles();
    }

    /** @return iterable<string, array{string, string}> */
    public static function addresses(): iterable
    {
        foreach ([
            'new'                       => 'account-confirm',
            'pending'                   => 'account-confirm',
            'active'                    => 'account-exists',
            'mixed'                     => 'account-exists',
            'staff'                     => 'account-exists-staff',
            'staff-pending'             => 'account-exists-staff',
            'deactivated'               => 'account-closed',
            'trash'                     => 'account-closed',
            'expired-registration'      => 'account-confirm',
            'manual-registration-trash' => 'account-closed',
        ] as $state => $mail) {
            yield $state => [$state, $mail];
        }
    }

    public function testRegistrationCannotClaimAStaffRecord(): void
    {
        $service = self::getContainer()->get(\App\Core\Customers\Application\Person\ManagePeople::class);
        $service->create(Uuid::v7()->toRfc4122(), ['mainPerson' => ['email' => 'person@example.org', 'lastName' => 'PrivateCanary']]);
        $before = TableSnapshot::table(self::db(), 'customer_person');
        $users = TableSnapshot::table(self::db(), 'app_user');
        $response = $this->post('/api/account/register', 'register', ['email' => 'PERSON@example.org', 'name' => 'Stranger', 'locale' => 'pl']);
        self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame($before, TableSnapshot::table(self::db(), 'customer_person'));
        self::assertSame($users, TableSnapshot::table(self::db(), 'app_user'));
        self::assertSame([], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
    }

    public function testStaffAndUnknownAddressesShareTheRegistrationDelayAndCooldown(): void
    {
        self::getContainer()->get(\App\Core\Customers\Application\Person\ManagePeople::class)->create(Uuid::v7()->toRfc4122(), ['mainPerson' => ['email' => 'person@example.org', 'lastName' => 'PrivateCanary']]);
        $register = self::getContainer()->get(\App\Core\Identity\Application\RegisterAccount::class);
        $budgets = self::getContainer()->get(\App\Core\Identity\Application\RegistrationBudgets::class);

        foreach (['person@example.org', 'unknown@example.org'] as $email) {
            $start = hrtime(true);
            $register('client', ['email' => $email, 'locale' => 'en']);
            self::assertGreaterThanOrEqual(100_000_000, hrtime(true) - $start);
            self::assertFalse($budgets->mail($email));
        }
    }

    #[DataProvider('addresses')]
    public function testAddressStatesHaveTheSameAnswerAndOnlyTheirSpecifiedSideEffects(string $state, string $mail): void
    {
        $user = 'new' === $state ? null : $this->account($state);
        $before = TableSnapshot::table(self::db(), 'app_user');
        $response = $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'name' => '  Alex  ', 'locale' => 'pl']);
        self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame([$mail], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy([]);
        self::assertInstanceOf(MailIntent::class, $intent);

        if ('account-confirm' !== $mail) {
            self::assertNull($intent->accountOwnerId);
            $payload = $intent->payload();
            self::assertIsArray($payload);
            self::assertIsArray($payload['request']);
            self::assertIsArray($payload['request']['fields']);
            self::assertArrayNotHasKey('accountOwnerId', $payload['request']['fields']);
        }
        self::assertSame(0, $this->hasher?->hashed);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        $stored = self::getContainer()->get(Users::class)->byEmail(EmailAddress::fromString('person@example.org'));
        self::assertInstanceOf(User::class, $stored);

        if ('new' === $state) {
            self::assertSame([Profile::Customer], $stored->profiles());
            self::assertSame(
                [
                    'pending',
                    null,
                    'Alex',
                    'pl',
                    true,
                ],
                [
                    $stored->status()->value,
                    $stored->passwordHash(),
                    $stored->displayName(),
                    $stored->locale(),
                    $stored->wasRegistered(),
                ]
            );
        } elseif ('expired-registration' === $state) {
            self::assertSame($user?->id, $stored->id);
            self::assertSame(UserStatus::Pending, $stored->status());
            self::assertNull($stored->restorationStatus());
            self::assertEquals($this->clock?->now(), $stored->registeredAt());
        } else {
            self::assertSame($before, TableSnapshot::table(self::db(), 'app_user'));
        }

        if ('account-confirm' === $mail) {
            $link = $this->mailLink();
            self::assertStringContainsString('/pl/konto/potwierdz-adres?token=', $link);
            self::assertStringStartsWith('http://localhost/', $link);
            self::assertNotSame($this->rawToken(), self::db()->fetchOne('SELECT token_hash FROM invitation'));
            self::assertSame('confirm', self::db()->fetchOne('SELECT purpose FROM invitation'));
            self::assertSame('customer', self::db()->fetchOne('SELECT role FROM mail_intent'));
            $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy([]);
            self::assertInstanceOf(MailIntent::class, $intent);
            $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
            self::assertStringContainsString('Europe/Berlin', StreamContents::read($mail->getTextBody() ?? ''));
            self::assertStringContainsString('Europe/Berlin', StreamContents::read($mail->getHtmlBody() ?? ''));
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function personaRegistrations(): iterable
    {
        yield 'confirmation' => ['new', 'account-confirm'];

        yield 'existing customer' => ['active', 'account-exists'];

        yield 'existing staff' => ['staff', 'account-exists-staff'];

        yield 'closed customer' => ['trash', 'account-closed'];
    }

    /** Models the SMTP side of the persona sink with native-stack routing; transport records delivery without network I/O. */
    #[DataProvider('personaRegistrations')]
    public function testRegistrationMailsReachThePersonaSink(string $state, string $kind): void
    {
        $container = self::getContainer();
        $container->get(OperatorSeeder::class)->seed();
        $operator = $container->get(AdministerOperator::class);
        $operator->replace([
            ...($operator->record() ?? throw new \LogicException()),
            'systemRecipients'     => ['owner@example.invalid'],
            'moderationRecipients' => ['writer@example.invalid'],
            'contactRecipients'    => ['desk@example.invalid'],
        ]);
        $policy = MailRoutePolicy::fromEnvironment([
            'DOCKER_MODE'               => 'e2e',
            'MAIL_TEST_SMTP_HOST'       => '127.0.0.1',
            'MAIL_TEST_SMTP_PORT'       => '10251',
            'MAIL_TEST_SMTP_ENCRYPTION' => 'none',
            'MAIL_TEST_SMTP_USERS'      => 'owner@example.invalid,writer@example.invalid,desk@example.invalid',
        ]);
        $container->set(MailRoutePolicy::class, $policy);
        $smtp = [
            'host'       => '127.0.0.1',
            'port'       => 10251,
            'encryption' => 'none',
            'username'   => 'owner@example.invalid',
            'password'   => $container->get(MailCredentialVault::class)->seal('synthetic-persona-password'),
        ];
        self::assertTrue($policy->admitsSmtpVerification($smtp));
        $account = MailAccount::create(
            'Persona sink',
            'Admin',
            $smtp,
            $smtp,
            $this->clock?->now() ?? throw new \LogicException(),
            'system:sink-seed'
        );
        $account->verifySmtpAtVersion($account->version(), $account->smtpFingerprint());
        $container->get(MailAccounts::class)->save($account);
        $transport = new RecordingTransport();
        $container->get(SwitchableTransportFactory::class)->use($transport);

        $initialMails = 0;

        if ('active' === $state) {
            $first = $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en']);
            self::assertSame(202, $first->getStatusCode());
            $token = $this->rawToken();
            $this->deliverRegistrationMail('account-confirm');
            $confirmed = $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD]);
            self::assertSame(204, $confirmed->getStatusCode());
            self::assertSame('active', self::db()->fetchOne('SELECT status FROM app_user'));
            $initialMails = 1;
        } elseif ('new' !== $state) {
            $this->account($state);
        }

        foreach (['en', 'de', 'pl'] as $locale) {
            $this->clock?->advance(1);
            self::db()->executeStatement('DELETE FROM rate_limit_states');
            // Existing accounts keep their saved language, independently of the submitted form language.
            self::db()->executeStatement('UPDATE app_user SET locale = ?', [$locale]);
            $container->get(EntityManagerInterface::class)->clear();
            $response = $this->post('/api/account/register', 'register', [
                'email'  => 'person@example.org',
                'locale' => $locale,
            ]);
            self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent(false)]);
            $this->deliverRegistrationMail($kind);
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        }
        self::assertCount($initialMails + 3, $transport->accepted);
    }

    public function testClosedModesUnknownMembersAndInvalidInputWriteNothing(): void
    {
        foreach (['invitation', 'off'] as $mode) {
            $this->mode($mode);
            $response = $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en']);
            self::assertSame([409, 'registration_closed'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        }
        $this->mode('open');
        self::assertSame(
            'invalid_request',
            $this->post(
                '/api/account/register',
                'register',
                [
                    'email'    => 'person@example.org',
                    'locale'   => 'en',
                    'profiles' => ['ROLE_ADMIN'],
                ]
            )->toArray(false)['code']
        );
        self::assertSame(
            422,
            $this->post(
                '/api/account/register',
                'register',
                [
                    'email'  => "bad\r\naddress",
                    'locale' => 'xx',
                    'name'   => ['array'],
                ]
            )->getStatusCode()
        );
        self::assertSame([0, 0, 0], $this->counts());
    }

    /** @return iterable<string, array{bool}> */
    public static function contactModes(): iterable
    {
        yield 'contact on' => [true];

        yield 'contact off' => [false];
    }

    #[DataProvider('contactModes')]
    public function testClosedAccountMailUsesOnlyTheAvailableFooterContactLink(bool $active): void
    {
        $container = self::getContainer();
        $container->get(OperatorSeeder::class)->seed();
        $container->set(OperatorMailFooter::class, new GetOperatorMailFooter(
            $container->get(GetPublicOperator::class),
            $container->get(PublicContacts::class),
            $container->get(LegalContent::class),
            $container->get(ModuleGate::class),
            'https://example.org',
            $container->get(SiteRepository::class),
        ));
        $container->get(ModuleStates::class)->save('contact', $active);
        $this->account('trash');
        $response = $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'pl']);
        self::assertSame(202, $response->getStatusCode());
        $intent = $container->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy([]);
        self::assertInstanceOf(MailIntent::class, $intent);
        $rendered = $container->get(MailMessageBuilder::class)->build($intent)->email;
        $html = StreamContents::read($rendered->getHtmlBody() ?? '');
        $text = StreamContents::read($rendered->getTextBody() ?? '');
        self::assertNotSame('', $html);
        self::assertNotSame('', $text);
        $link = '/pl/kontakt';
        self::assertSame($active, str_contains($html, $link));
        self::assertSame($active, str_contains($text, $link));
        self::assertSame($active ? 1 : 0, substr_count($html, 'class="mail-button"'));
    }

    public function testTrapAndFormTokenRunBeforePolicyValidationAndBudgets(): void
    {
        $this->mode('off');
        self::assertSame(
            202,
            $this->post(
                '/api/account/register',
                'register',
                [
                    'hp'       => 'filled',
                    'profiles' => ['ROLE_ADMIN'],
                    'sig'      => 'invalid',
                ]
            )->getStatusCode()
        );
        self::assertSame('token_invalid', $this->post('/api/account/register', 'register', ['sig' => 'invalid'])->toArray(false)['code']);
        self::assertSame([0, 0, 0], $this->counts());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));
    }

    public function testCooldownRenewalAndSingleUseConfirmationWithoutASession(): void
    {
        $body = ['email' => 'person@example.org', 'locale' => 'pl'];
        $this->post('/api/account/register', 'register', $body)->getContent();
        $old = $this->rawToken();
        $this->post('/api/account/register', 'register', $body)->getContent();
        self::assertSame([1, 1, 1], $this->counts());
        $this->clock?->advance(900);
        $this->post('/api/account/register', 'register', $body)->getContent();
        $token = $this->rawToken();
        self::assertNotSame($old, $token);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NOT NULL'));
        self::assertSame(410, $this->post('/api/account/confirm/check', 'confirm', ['token' => $old])->getStatusCode());

        for ($i = 0; $i < 2; ++$i) {
            self::assertSame(204, $this->post('/api/account/confirm/check', 'confirm', ['token' => $token])->getStatusCode());
        }
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
        self::assertSame(405, $this->client?->request('GET', '/api/account/confirm?token=' . $token)->getStatusCode());
        $this->mode('invitation');
        self::assertSame(409, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
        $this->mode('open');
        self::assertSame(422, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => 'short'])->getStatusCode());
        LeakedPasswordStub::$answers = [LeakedPasswordStub::leaked(self::PASSWORD)];
        self::assertSame(
            'compromised',
            $this->post(
                '/api/account/confirm',
                'confirm',
                [
                    'token'    => $token,
                    'password' => self::PASSWORD,
                ]
            )->toArray(false)['violations'][0]['code']
        );
        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout(), LeakedPasswordStub::timeout()];
        self::assertSame(
            'password_check_unavailable',
            $this->post(
                '/api/account/confirm',
                'confirm',
                [
                    'token'    => $token,
                    'password' => self::PASSWORD,
                ]
            )->toArray(false)['code']
        );
        $response = $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD]);
        self::assertSame(204, $response->getStatusCode());
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame(
            [
                'active',
                2,
            ],
            [
                self::db()->fetchOne('SELECT status FROM app_user'),
                (int) self::db()->fetchOne('SELECT security_version FROM app_user'),
            ]
        );
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
        self::assertSame(410, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
    }

    public function testBudgetsAndStoreFailureLeaveNoAccountOrMailBeyondTheLimit(): void
    {
        for ($i = 0; $i < 5; ++$i) {
            self::assertSame(
                202,
                $this->post(
                    '/api/account/register',
                    'register',
                    [
                        'email'  => 'person' . $i . '@example.org',
                        'locale' => 'en',
                    ]
                )->getStatusCode()
            );
        }
        $limited = $this->post('/api/account/register', 'register', ['email' => 'sixth@example.org', 'locale' => 'en']);
        self::assertSame(429, $limited->getStatusCode());
        self::assertSame('3600', $limited->getHeaders(false)['retry-after'][0]);
        self::assertSame([5, 5, 5], $this->counts());
        self::db()->executeStatement('DELETE FROM rate_limit_states');
        // Replace only the budget service before its first use in this new registration instance.
        $container = self::getContainer();
        $budget = new \App\Core\Identity\Application\RegistrationBudgets(
            new BrokenStorage(),
            $container->get('app.limiter_lock_factory'),
            $container->get(ClientKey::class),
            $container->get(Clock::class)
        );

        try {
            $budget->admit('198.51.100.1', 'fresh@example.org');
            self::fail('The budget must fail closed.');
        } catch (\App\Core\Shared\Application\Rejected $refusal) {
            self::assertSame(\App\Core\Shared\Application\Rejection::StoreUnavailable, $refusal->reason);
        }
        self::assertSame([5, 5, 5], $this->counts());
    }

    public function testAddressBudgetAndReadOnlyCheckBudgetAreIndependentOfRedemption(): void
    {
        $body = ['email' => 'person@example.org', 'locale' => 'en'];

        for ($i = 0; $i < 3; ++$i) {
            self::assertSame(202, $this->post('/api/account/register', 'register', $body)->getStatusCode());
        }
        self::assertSame(429, $this->post('/api/account/register', 'register', $body)->getStatusCode());
        self::assertSame([1, 1, 1], $this->counts());
        $token = $this->rawToken();

        for ($i = 0; $i < 60; ++$i) {
            self::assertSame(204, $this->post('/api/account/confirm/check', 'confirm', ['token' => $token])->getStatusCode());
        }
        self::assertSame(429, $this->post('/api/account/confirm/check', 'confirm', ['token' => $token])->getStatusCode());

        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(
                410,
                $this->post(
                    '/api/account/confirm',
                    'confirm',
                    [
                        'token' => str_repeat(
                            'x',
                            43
                        ),
                        'password' => self::PASSWORD,
                    ]
                )->getStatusCode()
            );
        }
        self::assertSame(429, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
    }

    public function testRetentionMovesOnlyOldRegisteredPendingCustomersAndIsIdempotent(): void
    {
        $now = $this->clock?->now() ?? throw new \LogicException();
        $users = self::getContainer()->get(Users::class);
        $old = User::registered(Uuid::v7()->toRfc4122(), EmailAddress::fromString('old@example.org'), null, 'en', $now->modify('-14 days'));
        $young = User::registered(Uuid::v7()->toRfc4122(), EmailAddress::fromString('young@example.org'), null, 'en', $now->modify('-14 days +1 second'));
        $invited = User::pending(
            Uuid::v7()->toRfc4122(),
            EmailAddress::fromString('invited@example.org'),
            [Profile::Customer],
            null,
            'en',
            $now->modify('-30 days')
        );
        $confirmed = User::registered(Uuid::v7()->toRfc4122(), EmailAddress::fromString('confirmed@example.org'), null, 'en', $now->modify('-30 days'));
        $confirmed->activate('hash');
        $staff = User::pending(
            Uuid::v7()->toRfc4122(),
            EmailAddress::fromString('staff@example.org'),
            [Profile::Contact],
            null,
            'en',
            $now->modify('-30 days')
        );

        foreach ([$old, $young, $invited, $confirmed, $staff] as $user) {
            $users->add($user);
        }
        $token = self::getContainer()->get(\App\Core\Identity\Application\LinkTokens::class)->issue(\App\Core\Identity\Domain\LinkPurpose::Confirm, $now);
        $links = self::getContainer()->get(\App\Core\Identity\Application\Invitations::class);
        $links->add(\App\Core\Identity\Domain\Invitation::issue(
            Uuid::v7()->toRfc4122(),
            $old,
            $token->hash,
            $token->expiresAt,
            null,
            $now,
            \App\Core\Identity\Domain\LinkPurpose::Confirm
        ));
        self::getContainer()->get(EntityManagerInterface::class)->flush();
        $logger = self::getContainer()->get('monolog.logger.security');
        self::assertInstanceOf(\Monolog\Logger::class, $logger);
        $audit = new \Monolog\Handler\TestHandler();
        $logger->pushHandler($audit);
        $task = self::getContainer()->get(TrashPendingRegistrationsTask::class);
        $task();
        $snapshot = self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id');
        $task();
        self::assertSame($snapshot, self::db()->fetchAllAssociative('SELECT * FROM app_user ORDER BY id'));
        self::assertSame(5, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
        $logger->popHandler();
        $records = array_values(array_filter(
            $audit->getRecords(),
            static fn (\Monolog\LogRecord $record): bool => 'user_trashed' === ($record->context['event'] ?? null)
        ));
        self::assertCount(1, $records);
        self::assertSame(
            [
                'event'   => 'user_trashed',
                'result'  => 'success',
                'actorId' => 'system',
                'userId'  => $old->id,
            ],
            (array_first($records) ?? throw new \LogicException('Missing registration trash audit.'))->context
        );
        self::assertSame('trash', $users->byId($old->id)?->status()->value);
        self::assertSame(UserStatus::Pending, $users->byId($old->id)?->restorationStatus());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE revoked_at IS NOT NULL'));

        foreach ([$young, $invited, $confirmed, $staff] as $unchanged) {
            self::assertSame($unchanged->status(), $users->byId($unchanged->id)?->status());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function confirmationPeriods(): iterable
    {
        foreach (['registered', 'staff-restored', 'registered-again', 'staff-invited'] as $state) {
            yield $state => [$state];
        }
    }

    #[DataProvider('confirmationPeriods')]
    public function testTrashTaskUsesTheCurrentConfirmationPeriod(string $state): void
    {
        $clock = $this->clock ?? throw new \LogicException();
        $users = self::getContainer()->get(Users::class);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $task = self::getContainer()->get(TrashPendingRegistrationsTask::class);
        $now = $clock->now();
        $email = EmailAddress::fromString('period@example.org');
        $user = 'staff-invited' === $state
            ? User::pending(Uuid::v7()->toRfc4122(), $email, [Profile::Customer], null, 'en', $now->modify('-30 days'))
            : User::registered(Uuid::v7()->toRfc4122(), $email, null, 'en', 'registered' === $state ? $now : $now->modify('-14 days'));
        $users->add($user);
        $em->flush();

        if (\in_array($state, ['staff-restored', 'registered-again'], true)) {
            $task();
            self::assertSame(UserStatus::Trash, $users->byId($user->id)?->status());
            $clock->advance(86400);

            if ('staff-restored' === $state) {
                $admin = self::staff('restore-admin@example.org');
                $current = $users->byId($user->id) ?? throw new \LogicException();
                self::getContainer()->get(\App\Core\Identity\Application\CustomerActions::class)->run(
                    $admin,
                    $user->id,
                    'restore',
                    ['version' => $current->version()],
                );
            } else {
                self::assertSame(202, $this->post('/api/account/register', 'register', ['email' => $email->value, 'locale' => 'en'])->getStatusCode());
            }
        }
        $em->clear();
        $stored = $users->byId($user->id) ?? throw new \LogicException();
        self::assertSame(UserStatus::Pending, $stored->status());
        self::assertEquals('staff-invited' === $state ? null : $clock->now(), $stored->registeredAt());

        $task();
        $clock->advance(14 * 86400 - 1);
        $task();
        self::assertSame(UserStatus::Pending, $users->byId($user->id)?->status());
        $clock->advance(1);
        $task();
        $em->clear();
        self::assertSame('staff-invited' === $state ? UserStatus::Pending : UserStatus::Trash, $users->byId($user->id)?->status());
    }

    public function testWebsiteForgotAdmitsOnlyActiveCustomersAndKeepsTheAdminEntryIndependent(): void
    {
        $customer = $this->account('active');
        $website = $this->post('/api/password/forgot', 'account-forgot', ['email' => 'person@example.org']);
        self::assertSame([202, ''], [$website->getStatusCode(), $website->getContent()]);
        self::assertStringContainsString('/pl/konto/zresetuj-haslo?token=', $this->mailLink());
        $token = $this->rawToken();
        self::assertSame('account', self::db()->fetchOne('SELECT entry FROM password_reset_request'));
        self::assertSame(202, $this->post('/api/password/forgot', 'forgot', ['email' => 'person@example.org'])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame('unchanged-hash', self::getContainer()->get(Users::class)->byId($customer->id)?->passwordHash());
        self::assertSame(410, $this->post('/api/password/reset', 'reset', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame(204, $this->post('/api/password/check', 'account-reset', ['token' => $token])->getStatusCode());
        self::assertSame(204, $this->post('/api/password/reset', 'account-reset', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertEqualsCanonicalizing(
            [
                'password-reset',
                'password-reset-notice',
            ],
            self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent ORDER BY created_at, id')
        );
        self::assertSame(2, self::getContainer()->get(Users::class)->byId($customer->id)?->securityVersion());
        self::assertSame(410, $this->post('/api/password/reset', 'account-reset', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
    }

    public function testForgotEntryMatrixAndSeparateBudgets(): void
    {
        foreach (['new', 'pending', 'staff', 'staff-pending', 'deactivated', 'trash'] as $state) {
            if ('new' !== $state) {
                // A single address is sufficient; remove only test fixtures between the independent cases.
                self::db()->executeStatement('DELETE FROM app_user');
                self::getContainer()->get(EntityManagerInterface::class)->clear();
                $this->account($state);
            }
            $response = $this->post('/api/password/forgot', 'account-forgot', ['email' => 'person@example.org']);
            self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            self::db()->executeStatement('DELETE FROM rate_limit_states');
        }
        self::db()->executeStatement('DELETE FROM app_user');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $mixed = $this->account('mixed');

        for ($i = 0; $i < 3; ++$i) {
            self::assertSame(202, $this->post('/api/password/forgot', 'account-forgot', ['email' => 'person@example.org'])->getStatusCode());
        }
        self::assertSame(429, $this->post('/api/password/forgot', 'account-forgot', ['email' => 'person@example.org'])->getStatusCode());
        self::assertSame(202, $this->post('/api/password/forgot', 'forgot', ['email' => 'person@example.org'])->getStatusCode());
        $links = self::db()->fetchFirstColumn('SELECT entry FROM password_reset_request ORDER BY created_at, id');
        self::assertSame(['account', 'admin'], $links);
        self::assertSame('unchanged-hash', self::getContainer()->get(Users::class)->byId($mixed->id)?->passwordHash());
        $adminLinkId = self::db()->fetchOne("SELECT id FROM password_reset_request WHERE entry = 'admin'");
        self::assertIsString($adminLinkId);
        self::assertStringContainsString('/admin/reset-password?token=', $this->mailLink($adminLinkId));
    }

    public function testModuleOffRetainsPublicRegistrationPolicyAndRecovery(): void
    {
        $client = $this->client ?? throw new \LogicException();
        $admin = self::staff('admin@example.org');
        self::signInAs($client, $admin);
        $identity = $client->request('GET', '/api/admin/settings/identity')->toArray();
        self::assertSame('open', $identity['registration']);
        $site = $client->request('GET', '/api/site')->toArray();
        self::assertSame('open', $site['account']['registration']);
        self::assertContains('customers', $site['modules']);
        $identity['registration'] = 'invalid';
        self::assertSame(
            422,
            $client->request(
                'PUT',
                '/api/admin/settings/identity',
                [
                    'headers' => ['Origin' => 'http://localhost'],
                    'json'    => $identity,
                ]
            )->getStatusCode()
        );
        $identity['registration'] = 'invitation';
        self::assertSame(
            'invitation',
            $client->request(
                'PUT',
                '/api/admin/settings/identity',
                [
                    'headers' => ['Origin' => 'http://localhost'],
                    'json'    => $identity,
                ]
            )->toArray()['registration']
        );
        self::getContainer()->get(ModuleStates::class)->save('customers', false);
        self::assertArrayNotHasKey('registration', $client->request('GET', '/api/admin/settings/identity')->toArray());
        $site = $client->request('GET', '/api/site')->toArray();
        self::assertSame('invitation', $site['account']['registration']);
        self::assertNotContains('customers', $site['modules']);
        self::assertSame(
            'invalid_request',
            $client->request(
                'PUT',
                '/api/admin/settings/identity',
                [
                    'headers' => ['Origin' => 'http://localhost'],
                    'json'    => $identity,
                ]
            )->toArray(false)['code']
        );

        self::assertSame(409, $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getStatusCode());
        self::assertSame(202, $this->post('/api/password/forgot', 'account-forgot', ['email' => 'unknown@example.org'])->getStatusCode());
        self::assertSame([1, 0, 0], $this->counts());
    }

    public function testAStoreOutageAnswers503WithoutWritingAnAccountOrMail(): void
    {
        self::getContainer()->set(\App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::WRITES));
        $response = $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en']);
        self::assertSame([503, 'store_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertSame([0, 0, 0], $this->counts());
    }

    public function testAQueueFailureRollsBackTheAccountAndLink(): void
    {
        $dispatcher = $this->createMock(\App\Core\Mail\Application\MailDispatcher::class);
        $dispatcher->method('isNew')->willReturn(true);
        $dispatcher->expects(self::once())->method('dispatch')->willThrowException(new \LogicException('Synthetic queue failure.'));
        self::getContainer()->set(\App\Core\Mail\Application\MailDispatcher::class, $dispatcher);
        self::assertSame(500, $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getStatusCode());
        self::assertSame([0, 0, 0], $this->counts());
    }

    public function testConfirmationRechecksPolicyAfterTakingTheAccountLock(): void
    {
        $mode = new class() implements \App\Core\Shared\Application\CustomerRegistrationMode {
            public int $reads = 0;

            public function current(): string
            {
                return ++$this->reads < 3 ? 'open' : 'invitation';
            }
        };
        self::getContainer()->set(\App\Core\Shared\Application\CustomerRegistrationMode::class, $mode);
        $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getContent();
        $token = $this->rawToken();
        $mode->reads = 0;
        self::assertSame(409, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame(3, $mode->reads);
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
    }

    public function testRegistrationClosedDuringHashingRefusesConfirmationUnderTheAccountLock(): void
    {
        self::assertNotNull($this->hasher);
        $this->hasher->onHash = static function (): void {
            // Simulate another writer without invalidating the request's settings snapshot.
            self::db()->update('module_settings', ['setting_value' => '"off"'], ['module' => 'customers', 'setting_key' => 'registration']);
        };
        $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getContent();
        $response = $this->post('/api/account/confirm', 'confirm', ['token' => $this->rawToken(), 'password' => self::PASSWORD]);

        self::assertSame(1, $this->hasher->hashed);
        self::assertSame([409, 'registration_closed'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation WHERE accepted_at IS NOT NULL'));
    }

    public function testExpiredAndUnknownConfirmationLinksHaveTheSameNeutralResponse(): void
    {
        $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getContent();
        $token = $this->rawToken();
        $this->clock?->advance(172800);
        $unknown = $this->post('/api/account/confirm/check', 'confirm', ['token' => str_repeat('x', 43)]);
        $expired = $this->post('/api/account/confirm/check', 'confirm', ['token' => $token]);
        self::assertSame([410, $unknown->getContent(false)], [$expired->getStatusCode(), $expired->getContent(false)]);
        self::assertSame(410, $this->post('/api/account/confirm', 'confirm', ['token' => $token, 'password' => self::PASSWORD])->getStatusCode());
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM app_user'));
        self::assertSame(0, $this->hasher?->hashed);
    }

    public function testFullQueueLeavesNoHalfRegisteredAccountOrConfirmation(): void
    {
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        \App\Tests\Support\MailWorker::queue(self::getContainer(), 'operator@example.org');
        self::assertSame(202, $this->post('/api/account/register', 'register', ['email' => 'person@example.org', 'locale' => 'en'])->getStatusCode());
        self::assertSame([0, 0, 1], $this->counts());
    }

    public function testRegistrationMailBudgetCapsFiftyAndFailsClosedAtTheHttpBoundary(): void
    {
        $budgets = self::getContainer()->get(\App\Core\Identity\Application\RegistrationBudgets::class);

        for ($i = 0; $i < 50; ++$i) {
            self::assertTrue($budgets->mail('person' . $i . '@example.org'));
        }

        try {
            $budgets->mail('last@example.org');
            self::fail('The registration mail budget must cap at fifty.');
        } catch (\App\Core\Shared\Application\Rejected $rejection) {
            self::assertSame(\App\Core\Shared\Application\Rejection::RateLimited, $rejection->reason);
            self::assertSame(3600, $rejection->retryAfter);
        }
        self::assertSame([0, 0, 0], $this->counts());
    }

    public function testPrivacyMarkersFollowTheModuleInPublicReadsAndAdminPreviews(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::getContainer()->set(
            LegalContent::class,
            new \App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent(\dirname(
                __DIR__,
                4
            ) . '/content', projectOverrides: false)
        );
        $renderer = self::getContainer()->get(\App\Core\Site\Application\GetLegalPage::class);
        $states = self::getContainer()->get(ModuleStates::class);

        foreach ([true, false] as $active) {
            $states->save('customers', $active);

            foreach (User::LOCALES as $locale) {
                $page = ($this->client ?? throw new \LogicException())->request('GET', '/api/legal/' . $locale . '/privacy')->toArray();
                $headings = [
                    'en' => 'Customer account',
                    'de' => 'Kundenkonto',
                    'pl' => 'Konto klienta',
                    'fr' => 'Compte client',
                    'es' => 'Cuenta de cliente',
                    'nl' => 'Klantaccount',
                    'it' => 'Account cliente',
                ];
                self::assertSame($active, str_contains($page['bodyHtml'], $headings[$locale]));
                self::assertStringNotContainsString('section:customers', $page['bodyHtml']);
                $preview = $renderer->render(
                    $locale,
                    'privacy',
                    "# Privacy\n\nAlways.\n<!-- section:customers -->Customer canary<!-- /section:customers -->",
                    new \DateTimeImmutable()
                );
                self::assertSame($active, str_contains($preview['bodyHtml'] ?? '', 'Customer canary'));
            }
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    private function deliverRegistrationMail(string $kind): void
    {
        $container = self::getContainer();
        $intent = $container->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(
            ['occasion' => $kind],
            ['createdAt' => 'DESC', 'id' => 'DESC']
        );
        self::assertInstanceOf(MailIntent::class, $intent);
        self::assertSame(MailRoutePolicy::SINK, $intent->transportRoute);
        ($container->get(SendMailIntentHandler::class))(new SendMailIntent($intent->id));
        $status = self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intent->id]);
        self::assertSame('accepted', $status);
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, string $form, array $body): ResponseInterface
    {
        $now = $this->clock?->now()->getTimestamp() ?? throw new \LogicException();

        return ($this->client ?? throw new \LogicException())->request(
            'POST',
            $path,
            [
                'headers' => [
                    'Origin'       => 'http://localhost',
                    'Content-Type' => 'application/json',
                ],
                'json' => $body + ['hp' => ''] + self::forge(
                    $now,
                    $now,
                    $form
                ),
            ]
        );
    }

    private function mode(string $mode): void
    {
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings() ?? throw new \LogicException();
        $settings->changeRegistration($mode);
        $site->saveSettings($settings);
    }

    private function account(string $state): User
    {
        $email = EmailAddress::fromString('person@example.org');
        $id = Uuid::v7()->toRfc4122();
        $at = new \DateTimeImmutable('2031-02-01');
        $registered = \in_array($state, ['pending', 'expired-registration', 'manual-registration-trash'], true);
        $profiles = match ($state) {
            'staff', 'staff-pending' => [Profile::Contact],
            'mixed'                  => [Profile::Admin, Profile::Customer],
            default                  => [Profile::Customer],
        };
        $user = $registered ? User::registered(
            $id,
            $email,
            null,
            'pl',
            $at
        ) : ('staff-pending' === $state ? User::pending(
            $id,
            $email,
            $profiles,
            null,
            'pl',
            $at
        ) : User::active(
            $id,
            $email,
            $profiles,
            'unchanged-hash',
            'pl',
            $at
        ));

        match ($state) {
            'deactivated'                        => $user->deactivate(),
            'trash', 'manual-registration-trash' => $user->trash(),
            'expired-registration'               => $user->expireRegistration(),
            default                              => null,
        };
        self::getContainer()->get(Users::class)->add($user);

        return $user;
    }

    private function mailLink(?string $recordId = null): string
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $intent = $em->getRepository(MailIntent::class)->findOneBy(
            null === $recordId ? [] : ['recordId' => $recordId],
            [
                'createdAt' => 'DESC',
                'id'        => 'DESC',
            ]
        );
        self::assertInstanceOf(MailIntent::class, $intent);
        $payload = $intent->payload();
        $request = $payload['request'] ?? null;
        self::assertIsArray($request);
        $fields = $request['fields'] ?? null;
        self::assertIsArray($fields);
        self::assertIsString($fields['link'] ?? null);

        return self::getContainer()->get(FieldSealer::class)->open($fields['link']);
    }

    private function rawToken(): string
    {
        parse_str((string) parse_url($this->mailLink(), PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return $query['token'];
    }

    /** @return list<int> */
    private function counts(): array
    {
        return array_map(
            static fn (string $table): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table),
            [
                'app_user',
                'invitation',
                'mail_intent',
            ]
        );
    }
}
