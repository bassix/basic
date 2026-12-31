<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountPages;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\StaffDirectory;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\DoctrineMailDispatcher;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff invitations by the admins (R-32-31 steps 1 to 4 and 8, R-32-34, R-32-36, R-32-38, R-95-35 to R-95-37): one
 * transaction creates the `pending` account, the invitation and its mail; renewing and revoking kill the earlier links at
 * once; the worker never sends the link of a dead invitation; the user list is for admins only.
 */
#[Group('critical')]
final class StaffInvitationTest extends ApiTestCase
{
    use InvitedAccounts;
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string NEW_PASSWORD = 'a fresh and long passphrase';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string GONE = '{"type":"about:blank","title":"Gone","status":410,"detail":"This link is invalid or has expired.","code":"link_invalid"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function setUp(): void
    {
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    public function testAnAdminInvitesAPendingAccountWithItsInvitationAndMailInOneTransaction(): void
    {
        [$client, $admin] = $this->admin();

        $response = $this->inviteVia($client, ['email' => ' New@Example.ORG ', 'displayName' => 'Nina', 'locale' => 'fr', 'profiles' => ['ROLE_CONTACT']]);

        self::assertSame(201, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $body = $response->toArray();
        $user = self::db()->fetchAssociative("SELECT * FROM app_user WHERE email = 'new@example.org'");
        self::assertIsArray($user);
        self::assertSame(['pending', null, '["ROLE_CONTACT"]', 'fr', 'Nina'], [$user['status'], $user['password_hash'], $user['profiles'], $user['locale'], $user['display_name']]);
        self::assertSame([
            'id'                 => $user['id'],
            'email'              => 'new@example.org',
            'displayName'        => 'Nina',
            'status'             => 'pending',
            'profiles'           => ['ROLE_CONTACT'],
            'locale'             => 'fr',
            'createdAt'          => '2031-03-04T10:00:00+00:00',
            'lastLoginAt'        => null,
            'invitation'         => ['state' => 'open', 'expiresAt' => '2031-03-06T10:00:00+00:00', 'delivery' => 'queued', 'hint' => 'mail_transport'],
            'reactivationStatus' => null, 'restorationStatus' => null,
        ], $body);
        $invitation = self::db()->fetchAssociative('SELECT * FROM invitation');
        self::assertIsArray($invitation);
        self::assertSame([$user['id'], 'invite', '2031-03-06 10:00:00', $admin, 1], [$invitation['user_id'], $invitation['purpose'], $invitation['expires_at'], $invitation['created_by'], (int) $invitation['security_version']]);

        $request = $this->mailRequest();
        $base = $_SERVER['APP_PUBLIC_BASE_URL'] ?? null;
        self::assertIsString($base);
        self::assertSame(['invitation', $invitation['id'], 'staff', 'new@example.org', 'fr'], [$request->occasion, $request->recordId, $request->role, $request->address, $request->locale]);
        self::assertSame(['link', 'expiresAt', 'accountOwnerId', 'recipientName'], array_keys($request->fields));
        self::assertSame($user['id'], $request->fields['accountOwnerId']);
        self::assertSame('Nina', $request->fields['recipientName']);
        $link = $request->fields['link'];
        self::assertIsString($link);
        self::assertStringStartsWith(FieldSealer::PREFIX, $link, 'The link is sealed before it is queued (R-95-35).');
        self::assertMatchesRegularExpression('~^' . preg_quote(rtrim($base, '/'), '~') . '/admin/invitation\?token=[A-Za-z0-9_-]{43}$~', self::getContainer()->get(FieldSealer::class)->open($link));

        foreach (['mail_intent', 'messenger_messages'] as $table) {
            self::assertStringNotContainsString('token=', (string) json_encode(self::db()->fetchAllAssociative('SELECT * FROM ' . $table)), 'No raw token in ' . $table . ' before sending.');
        }
        self::assertSame('06.03.2031 11:00 (Europe/Berlin)', $request->fields['expiresAt']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
    }

    public function testAFailureAfterTheInvitationInsertRollsBackAccountInvitationAndMail(): void
    {
        $client = $this->https();
        $client->getKernelBrowser()->disableReboot();
        $container = self::getContainer();
        // The real dispatcher writes the intent and its message, then the request fails before the commit (R-32-38).
        $real = new DoctrineMailDispatcher($container->get(EntityManagerInterface::class), $container->get(MailIntents::class), $container->get(MessageBusInterface::class), $container->get(Clock::class), $container->get(GetOperatorMailRouting::class), $container->get(MailConfiguration::class), $container->get(MailRoutePolicy::class), $container->get(LoggerInterface::class));
        $container->set(MailDispatcher::class, new readonly class($real) implements MailDispatcher {
            public function __construct(private MailDispatcher $inner)
            {
            }

            public function dispatch(NotificationRequest $request): string
            {
                $this->inner->dispatch($request);

                throw new \RuntimeException('Forced failure after the inserts.');
            }

            public function cancelQueued(string $occasion, array $recordIds, string $reason): void
            {
                $this->inner->cancelQueued($occasion, $recordIds, $reason);
            }

            public function isNew(NotificationRequest $request): bool
            {
                return $this->inner->isNew($request);
            }
        });
        self::signInAs($client, self::staff('admin@example.org'));

        self::assertSame(500, $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->getStatusCode());

        foreach (["app_user WHERE status = 'pending'", 'invitation', 'mail_intent', 'messenger_messages'] as $table) {
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table), $table . ' is rolled back.');
        }
    }

    public function testAnAddressInUseIs409AndTheAccountStaysAsItIs(): void
    {
        [$client, $admin] = $this->admin();
        $before = $this->account($admin);

        self::assertSame(201, $this->inviteVia($client, ['email' => 'New@X.org', 'profiles' => ['ROLE_EDITORIAL']])->getStatusCode());
        $second = $this->inviteVia($client, ['email' => 'new@x.org', 'profiles' => ['ROLE_ADMIN']]);
        $active = $this->inviteVia($client, ['email' => 'ADMIN@example.org', 'displayName' => 'Mallory', 'profiles' => ['ROLE_CONTACT']]);

        foreach ([$second, $active] as $response) {
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
            self::assertStringNotContainsString('x.org', $response->getContent(false));
        }
        self::assertSame(['["ROLE_EDITORIAL"]'], self::db()->fetchFirstColumn("SELECT profiles FROM app_user WHERE email = 'new@x.org'"));
        self::assertSame($before, $this->account($admin), 'The active account is never changed.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testAFullMailQueueRefusesInvitationAndRenewalWith429AndChangesNothing(): void
    {
        [$client] = $this->admin();
        $id = $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->toArray()['id'];
        self::assertIsString($id);
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');

        foreach ([$this->inviteVia($client, ['email' => 'other@example.org', 'profiles' => ['ROLE_EDITORIAL']]), $this->post($client, '/api/admin/users/' . $id . '/invite')] as $response) {
            self::assertSame(429, $response->getStatusCode());
            self::assertSame('rate_limited', json_decode($response->getContent(false), true)['code'] ?? null);
            self::assertArrayHasKey('retry-after', $response->getHeaders(false));
        }
        self::assertSame(['new@example.org'], self::db()->fetchFirstColumn("SELECT email FROM app_user WHERE status = 'pending'"));
        self::assertSame([1, null], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'), self::db()->fetchOne('SELECT revoked_at FROM invitation')], 'The open invitation stays open.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    /** @return iterable<string, array{array<string, mixed>, string, list<array{field: string, code: string}>}> */
    public static function refusedInput(): iterable
    {
        $valid = ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']];

        yield 'no profiles' => [['email' => 'new@example.org', 'profiles' => []], 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'empty profile object' => [['email' => 'new@example.org', 'profiles' => new \stdClass()], 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'numeric profile object' => [['email' => 'new@example.org', 'profiles' => (object) ['ROLE_ADMIN']], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'object among profiles' => [['email' => 'new@example.org', 'profiles' => ['ROLE_ADMIN', new \stdClass()]], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'profiles missing' => [['email' => 'new@example.org'], 'validation', [['field' => 'profiles', 'code' => 'required']]];

        yield 'unknown profile' => [['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL', 'ROLE_ROOT']], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'profile as a string' => [['email' => 'new@example.org', 'profiles' => 'ROLE_ADMIN'], 'validation', [['field' => 'profiles', 'code' => 'invalid']]];

        yield 'address missing' => [['profiles' => ['ROLE_EDITORIAL']], 'validation', [['field' => 'email', 'code' => 'required']]];

        yield 'bad address and language' => [['email' => 'not an address', 'locale' => 'sv'] + $valid, 'validation', [['field' => 'email', 'code' => 'invalid'], ['field' => 'locale', 'code' => 'invalid']]];

        yield 'address the mailer refuses' => [['email' => 'person@.example.org'] + $valid, 'validation', [['field' => 'email', 'code' => 'invalid']]];

        yield 'long name' => [['displayName' => str_repeat('n', 101)] + $valid, 'validation', [['field' => 'displayName', 'code' => 'too_long']]];

        yield 'status set by the client' => [['status' => 'active'] + $valid, 'invalid_request', []];

        yield 'password set by the client' => [['password' => 'long enough password'] + $valid, 'invalid_request', []];
    }

    /**
     * @param array<string, mixed>                     $body
     * @param list<array{field: string, code: string}> $violations
     */
    #[DataProvider('refusedInput')]
    public function testRefusedInputCreatesNothing(array $body, string $code, array $violations): void
    {
        [$client] = $this->admin();

        $response = $this->inviteVia($client, $body);

        self::assertSame(422, $response->getStatusCode());
        $problem = json_decode($response->getContent(false), true);
        self::assertIsArray($problem);
        self::assertSame($code, $problem['code']);
        self::assertSame($violations, $problem['violations'] ?? []);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
    }

    public function testTheWorkerSendsAnOpenInvitationAndDropsTheTokenWithThePayload(): void
    {
        [$client] = $this->admin();
        $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']]);
        $token = $this->tokens()[0];
        $server = new RecordingTransport();

        (MailWorker::handler(self::getContainer(), $server))(new SendMailIntent($this->intents()[0]->id));

        self::assertCount(1, $server->accepted);
        self::assertSame(['accepted', null], [self::db()->fetchOne('SELECT status FROM mail_intent'), self::db()->fetchOne('SELECT payload FROM mail_intent')]);

        foreach (['mail_intent', 'messenger_messages', 'invitation'] as $table) {
            self::assertStringNotContainsString($token, (string) json_encode(self::db()->fetchAllAssociative('SELECT * FROM ' . $table)), 'No raw token in ' . $table . ' after acceptance.');
        }
        self::assertSame('accepted', $this->list($client)['items'][1]['invitation']['delivery']);
    }

    public function testTheListHintsAtTheMissingMailTransportOnlyWhileThereIsNone(): void
    {
        [$client] = $this->admin();
        $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']]);
        $container = self::getContainer();

        self::assertSame('mail_transport', $this->list($client)['items'][1]['invitation']['hint'], 'The test environment sends through null://.');
        $smtp = new MailConfiguration('smtp://mail.example.org:587', 'site@example.org', 'bounce@example.org', 'reply@example.org', 300);
        $directory = new StaffDirectory(
            $container->get(Users::class),
            $container->get(Invitations::class),
            $container->get(MailHistory::class),
            $container->get(Clock::class),
            $smtp,
            $container->get(AccountPages::class),
        );

        $invitation = $directory->all()[1]->invitation;
        self::assertIsArray($invitation);
        self::assertSame(['open', null], [$invitation['state'], $invitation['hint']]);
    }

    public function testTheWorkerCancelsTheMailOfAnInvitationRevokedBeforeItRan(): void
    {
        [$client] = $this->admin();
        $id = $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->toArray()['id'];
        self::assertIsString($id);
        self::assertSame(200, $this->post($client, '/api/admin/users/' . $id . '/revoke-invitation')->getStatusCode());
        $server = new RecordingTransport();

        (MailWorker::handler(self::getContainer(), $server))(new SendMailIntent($this->intents()[0]->id));

        self::assertSame([], $server->accepted, 'No SMTP acceptance.');
        $intent = self::db()->fetchAssociative('SELECT status, failure_reason, payload FROM mail_intent');
        self::assertSame(['status' => 'cancelled', 'failure_reason' => 'invitation_revoked', 'payload' => null], $intent);
        self::assertSame(['state' => 'revoked', 'expiresAt' => '2031-03-06T10:00:00+00:00', 'delivery' => 'cancelled', 'hint' => 'mail_transport'], $this->list($client)['items'][1]['invitation']);
    }

    public function testANewInvitationKillsTheOldLinkAndOnlyThePendingAccountGetsOne(): void
    {
        [$client, $admin] = $this->admin();
        $id = $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->toArray()['id'];
        self::assertIsString($id);
        $before = $this->account($admin);

        $renewed = $this->post($client, '/api/admin/users/' . $id . '/invite');
        $refused = $this->post($client, '/api/admin/users/' . $admin . '/invite');

        self::assertSame(200, $renewed->getStatusCode());
        self::assertSame('open', $renewed->toArray()['invitation']['state']);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame([['field' => 'status', 'code' => 'not_pending']], json_decode($refused->getContent(false), true)['violations'] ?? null);
        self::assertSame($before, $this->account($admin), 'Password, profiles and version of the active account stay.');
        self::assertSame(404, $this->post($client, '/api/admin/users/01890000-0000-7000-8000-000000000404/invite')->getStatusCode());
        [$old, $new] = $this->tokens();
        self::assertSame(self::GONE, $this->accept($client, $old)->getContent(false));
        self::assertSame(204, $this->accept($client, $new)->getStatusCode());
        $row = $this->account($id);
        self::assertSame('active', $row['status']);
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify($row['password_hash'], PlainPassword::fromString(self::NEW_PASSWORD)));
    }

    public function testARevocationKillsTheLinkAtOnce(): void
    {
        [$client, $admin] = $this->admin();
        $id = $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->toArray()['id'];
        self::assertIsString($id);

        $response = $this->post($client, '/api/admin/users/' . $id . '/revoke-invitation');

        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['pending', 'revoked'], [$response->toArray()['status'], $response->toArray()['invitation']['state']]);
        self::assertSame(self::GONE, $this->accept($client, $this->tokens()[0])->getContent(false));
        self::assertSame('pending', $this->account($id)['status']);
        self::assertSame(422, $this->post($client, '/api/admin/users/' . $admin . '/revoke-invitation')->getStatusCode());
        self::assertSame(404, $this->post($client, '/api/admin/users/unknown/revoke-invitation')->getStatusCode());
    }

    public function testTheListShowsStatusProfilesLastSignInAndInvitationStateToAdminsOnly(): void
    {
        $client = $this->https();
        self::staff('admin@example.org');
        $contact = self::staff('contact@example.org', profiles: [Profile::Contact]);
        $editor = self::staff('editor@example.org', profiles: [Profile::Editorial]);
        self::staff('gone@example.org', 'deactivated', [Profile::Editorial]);
        [$open] = self::invite('open@example.org', [Profile::Contact]);
        [$expired] = self::invite('late@example.org');
        self::db()->executeStatement("UPDATE invitation SET expires_at = '2031-03-04 09:59:59' WHERE user_id = ?", [$expired]);
        self::assertSame(200, $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN], 'json' => self::credentials('admin@example.org')])->getStatusCode());

        $items = $this->list($client)['items'];

        $rows = array_column(array_map(static fn (array $item): array => [$item['email'], [$item['status'], $item['profiles'], $item['lastLoginAt'], $item['invitation']['state'] ?? null, null === $item['invitation'] ? 'none' : $item['invitation']['delivery']]], $items), 1, 0);
        self::assertSame([
            'admin@example.org'   => ['active', ['ROLE_ADMIN'], '2031-03-04T10:00:00+00:00', null, 'none'],
            'contact@example.org' => ['active', ['ROLE_CONTACT'], null, null, 'none'],
            'editor@example.org'  => ['active', ['ROLE_EDITORIAL'], null, null, 'none'],
            'gone@example.org'    => ['deactivated', ['ROLE_EDITORIAL'], null, null, 'none'],
            'open@example.org'    => ['pending', ['ROLE_CONTACT'], null, 'open', null],
            'late@example.org'    => ['pending', ['ROLE_EDITORIAL'], null, 'expired', null],
        ], $rows);
        self::assertSame($open, $items[4]['id']);

        foreach ([$contact, $editor] as $staff) {
            $other = $this->https();
            self::signInAs($other, $staff);
            $response = $other->request('GET', '/api/admin/users');
            self::assertSame(403, $response->getStatusCode());
            self::assertSame(self::FORBIDDEN, $response->getContent(false));
            self::assertSame(403, $this->inviteVia($other, ['email' => 'x@example.org', 'profiles' => ['ROLE_EDITORIAL']])->getStatusCode());
            self::assertSame(403, $this->post($other, '/api/admin/users/' . $open . '/revoke-invitation')->getStatusCode());
        }
        self::assertSame('open', $this->list($client)['items'][4]['invitation']['state'], 'The refused requests changed nothing.');
    }

    public function testSecurityEventsNameActorAndTargetButNoTokenOrAddress(): void
    {
        [$client, $admin] = $this->admin();
        $text = '';
        $events = [];
        // The handler is reset with the services after every request, so the records are collected after each.
        $collect = static function () use (&$text, &$events): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            foreach ($handler->getRecords() as $record) {
                $text .= $record->message . json_encode([$record->context, $record->extra]) . "\n";

                if (str_starts_with((string) ($record->context['event'] ?? ''), 'invitation_')) {
                    $events[] = [$record->channel, $record->context['event'], $record->context['result'], $record->context['actorId'], $record->context['userId'] ?? null];
                }
            }
            $handler->clear();
        };
        $id = $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']])->toArray()['id'];
        $collect();
        $this->post($client, '/api/admin/users/' . $id . '/invite');
        $collect();
        $this->post($client, '/api/admin/users/' . $id . '/revoke-invitation');
        $collect();
        $this->inviteVia($client, ['email' => 'new@example.org', 'profiles' => ['ROLE_EDITORIAL']]);
        $collect();

        self::assertSame([
            ['security', 'invitation_created', 'success', $admin, $id],
            ['security', 'invitation_renewed', 'success', $admin, $id],
            ['security', 'invitation_revoked', 'success', $admin, $id],
            ['security', 'invitation_created', 'failure', $admin, $id],
        ], $events);

        foreach ([...$this->tokens(), 'new@example.org'] as $secret) {
            self::assertStringNotContainsString($secret, $text);
        }
    }

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (User::LOCALES as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testTheInvitationMailExistsInEveryAdminLanguage(string $locale): void
    {
        $this->https();
        $container = self::getContainer();
        $fields = ['link' => 'https://example.com/admin/invitation?token=' . str_repeat('t', 43), 'expiresAt' => '2031-03-06 10:00 UTC'];
        $sealed = ['link' => $container->get(FieldSealer::class)->seal($fields['link'])] + $fields;
        $intent = MailWorker::intent($container, MailWorker::queue($container, 'new@example.org', 'staff', $sealed, null, $locale, 'invitation', new BrandingSnapshot('Example Site', 'en', User::LOCALES, '#112233')));

        $email = $container->get(MailMessageBuilder::class)->build($intent)->email;

        foreach ([(string) $email->getTextBody(), (string) $email->getHtmlBody()] as $part) {
            self::assertStringContainsString('Example Site', $part);
            self::assertStringContainsString($fields['link'], $part);
            self::assertStringContainsString($fields['expiresAt'], $part);
        }

        if ('it' === $locale) {
            self::assertSame('Ha ricevuto un invito per Example Site', $email->getSubject());
        } else {
            self::assertSame('en' === $locale, str_starts_with((string) $email->getSubject(), 'You are invited'), 'Translated for ' . $locale . '.');
        }
    }

    /** @return array{Client, string} a client with an admin session and the admin's id */
    private function admin(): array
    {
        $client = $this->https();
        $admin = self::staff('admin@example.org');
        self::signInAs($client, $admin);

        return [$client, $admin];
    }

    private function https(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function inviteVia(Client $client, array $body): ResponseInterface
    {
        return $client->request('POST', '/api/admin/users/invitations', ['headers' => ['Origin' => self::ORIGIN], 'json' => $body]);
    }

    private function post(Client $client, string $path): ResponseInterface
    {
        return $client->request('POST', $path, ['headers' => ['Origin' => self::ORIGIN], 'json' => new \stdClass()]);
    }

    /** @return array<string, mixed> */
    private function list(Client $client): array
    {
        $response = $client->request('GET', '/api/admin/users');
        self::assertSame(200, $response->getStatusCode());

        return $response->toArray();
    }

    private function accept(Client $client, string $token): ResponseInterface
    {
        $now = self::now();

        return $client->request('POST', '/api/invitations/accept', ['headers' => ['Origin' => self::ORIGIN, 'REMOTE_ADDR' => '198.51.100.10'], 'json' => ['token' => $token, 'password' => self::NEW_PASSWORD, 'hp' => ''] + self::forge($now, $now, 'invite')]);
    }

    /** @return list<MailIntent> */
    private function intents(): array
    {
        return self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findBy(['occasion' => 'invitation'], ['createdAt' => 'ASC']);
    }

    private function mailRequest(): NotificationRequest
    {
        $intents = $this->intents();
        self::assertCount(1, $intents);
        $payload = $intents[0]->payload();
        self::assertIsArray($payload);
        self::assertIsArray($payload['request']);

        return NotificationRequest::fromArray($payload['request']);
    }

    /** @return list<string> the raw tokens of the queued invitation mails, oldest invitation first (UUID v7 record ids) */
    private function tokens(): array
    {
        $tokens = [];

        $sealer = self::getContainer()->get(FieldSealer::class);

        foreach (self::db()->fetchFirstColumn("SELECT payload FROM mail_intent WHERE occasion = 'invitation' ORDER BY record_id") as $payload) {
            $link = json_decode((string) $payload, true)['request']['fields']['link'] ?? null;

            if (\is_string($link) && 1 === preg_match('~\?token=([A-Za-z0-9_-]{43})$~', $sealer->open($link), $match)) {
                $tokens[] = $match[1];
            }
        }

        return [] !== $tokens ? $tokens : self::fail('No invitation mail carries a link.');
    }

    /** @return array<string, mixed> */
    private function account(string $id): array
    {
        $row = self::db()->fetchAssociative('SELECT status, password_hash, profiles, security_version, display_name FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);

        return $row;
    }
}
