<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Infrastructure\Persistence\DoctrinePasswordResetRequests;
use App\Core\Identity\Infrastructure\Persistence\DoctrineUsers;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Infrastructure\Crypto\SodiumFieldSealer;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Application\SettingsAntiSpam;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\PersistingStoreInterface;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Mime\Email;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Password recovery (R-32-11, R-32-25, R-95-12, R-95-15, R-95-19, R-95-34 to R-95-37): "forgot" answers the same 202
 * for every address and mails a link from the public base URL to active accounts only, with a cooldown and a notice to
 * the system recipients; the link sets a new password once, ends every session and every other link of the account and
 * queues a neutral notice; every dead link is the same 410 and changes nothing.
 */
#[Group('critical')]
final class PasswordRecoveryTest extends ApiTestCase
{
    use InvitedAccounts;
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string NEW_PASSWORD = 'a fresh and long passphrase';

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

    public function testForgotTakesTheSameStepsForEveryAddressAndOnlyAnActiveAccountGetsALink(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->getKernelBrowser()->disableReboot();
        $trace = new \ArrayObject();
        $this->traceSteps($trace);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::staff('anna@example.org');
        self::staff('pia@example.org', 'pending');
        self::staff('dora@example.org', 'deactivated');
        $answers = $steps = $dispatched = [];

        foreach (['anna@example.org', 'nobody@example.org', 'pia@example.org', 'dora@example.org', 'not an address', 42] as $i => $email) {
            $trace->exchangeArray([]);
            $response = $this->forgot($client, $email, ip: '198.51.100.' . $i);
            $answers[] = [$response->getStatusCode(), $response->getContent(), $response->getHeaders()['cache-control'][0], $response->getHeaders()['content-type'][0] ?? null];
            $taken = $sent = [];

            foreach ($trace as $step) {
                \assert(\is_string($step));

                if (str_starts_with($step, 'dispatch')) {
                    $sent[] = $step;
                } else {
                    $taken[] = $step;
                }
            }
            $steps[] = $taken;
            $dispatched[] = $sent;
        }

        self::assertSame(202, $answers[0][0]);
        self::assertSame([$answers[0]], array_values(array_unique($answers, \SORT_REGULAR)), 'One answer for every address.');
        self::assertStringContainsString('no-store', $answers[0][2]);
        // The same steps up to the stubbed dispatcher (R-95-15): budgets, lookup, the lock of the account or address, reload, cooldown query, queue lock, transaction and queue budget.
        $expected = ['lock forgot_client', 'lock forgot_email', 'lock forgot_notice', 'byEmail', 'lock account', 'byId', 'requestedSince', 'lock mail-admission', 'transaction', 'queue budget'];

        foreach ($steps as $i => $taken) {
            self::assertSame($expected, $taken, 'Address ' . $i . ' takes the same steps.');
        }
        self::assertSame([['dispatch check password-reset', 'dispatch password-reset anna@example.org'], [], [], [], [], []], $dispatched);
        self::assertSame(['anna@example.org'], self::db()->fetchFirstColumn('SELECT u.email FROM password_reset_request r JOIN app_user u ON u.id = r.user_id'), 'A row only for the active account.');
        self::assertSame(['active', 'pending', 'deactivated'], self::db()->fetchFirstColumn("SELECT status FROM app_user ORDER BY CASE email WHEN 'anna@example.org' THEN 1 WHEN 'pia@example.org' THEN 2 ELSE 3 END"), 'Forgot activates nothing.');
    }

    public function testAFullQueueDropsTheWholeSetAndStillAnswersTheSame(): void
    {
        $client = $this->https();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::staff('anna@example.org');
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 2');
        // The worker is stopped: two contact mails wait in the queue.
        MailWorker::queue(self::getContainer(), 'office@example.com');
        MailWorker::queue(self::getContainer(), 'office@example.com', occasion: 'probe-other');
        self::getContainer()->get(EntityManagerInterface::class)->flush();

        $response = $this->forgot($client, 'anna@example.org');

        self::assertSame([202, ''], [$response->getStatusCode(), $response->getContent()]);
        self::assertSame([0, 2], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')], 'Neither the link nor its row.');

        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 3');
        self::assertSame(202, $this->forgot($client, 'anna@example.org')->getStatusCode());
        self::assertSame([1, 1], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request'), $this->mails('password-reset')]);

        // The third request needs room for the notice too (the link is held back by the cooldown): the set fits.
        self::assertSame(202, $this->forgot($client, 'anna@example.org')->getStatusCode());
        self::assertSame([1, 0], [$this->mails('password-reset'), $this->mails('password-reset-requests')], 'No room for the notice: it is dropped.');
    }

    public function testADeactivationThatTakesTheAccountLockFirstStopsTheLink(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $client->getKernelBrowser()->disableReboot();
        $store = new InterferingLockStore(AcceptInvitation::lockKey($id), static function () use ($id): void {
            self::db()->executeStatement("UPDATE app_user SET status = 'deactivated', security_version = 2 WHERE id = ?", [$id]);
        });
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory($store));

        self::assertSame(202, $this->forgot($client, 'anna@example.org')->getStatusCode());
        self::assertSame(1, $store->acquired);
        self::assertSame([0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request'), $this->mails('password-reset')]);
    }

    public function testTheLinkIsBuiltFromThePublicBaseUrlAndNeverFromTheRequest(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');

        $this->forgot($client, 'anna@example.org', headers: ['Host' => 'evil.example', 'X-Forwarded-Host' => 'evil.example']);

        $request = $this->mailRequest('password-reset');
        self::assertArrayNotHasKey('accountOwnerId', $request->fields);
        self::assertNull($this->intent('password-reset')->accountOwnerId);
        $base = $_SERVER['APP_PUBLIC_BASE_URL'] ?? null;
        self::assertIsString($base);
        self::assertSame(['staff', 'anna@example.org', 'de'], [$request->role, $request->address, $request->locale]);
        self::assertStringStartsWith(FieldSealer::PREFIX, $request->fields['link'], 'The link is sealed before it is queued (R-95-35).');
        self::assertMatchesRegularExpression('~^' . preg_quote(rtrim($base, '/'), '~') . '/admin/reset-password\?token=[A-Za-z0-9_-]{43}$~', self::getContainer()->get(FieldSealer::class)->open($request->fields['link']));
        self::assertStringNotContainsString('evil.example', (string) json_encode(self::db()->fetchAllAssociative('SELECT * FROM mail_intent')));
        $row = self::db()->fetchAssociative('SELECT user_id, expires_at, security_version, used_at FROM password_reset_request');
        self::assertIsArray($row);
        self::assertSame([$id, '2031-03-04 11:00:00', 1, null], [$row['user_id'], $row['expires_at'], (int) $row['security_version'], $row['used_at']]);
    }

    public function testTheTokenIsStoredAsAKeyedHashAndLeavesNoTraceInLogsAnswersOrDeliveredMails(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        $secret = self::getContainer()->getParameter('kernel.secret');
        self::assertIsString($secret);
        self::assertSame(hash_hmac('sha256', 'link|reset|' . $token, $secret), self::db()->fetchOne('SELECT token_hash FROM password_reset_request'));
        $queued = (string) json_encode(self::db()->fetchAllAssociative('SELECT * FROM mail_intent'));
        self::assertStringNotContainsString($token, $queued, 'The raw token is not in the queue before sending.');
        self::assertStringNotContainsString('reset-password', str_replace('\\/', '/', $queued), 'Neither is the link.');

        $server = new RecordingTransport();
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'password-reset']);
        self::assertInstanceOf(MailIntent::class, $intent);
        (MailWorker::handler(self::getContainer(), $server))(new SendMailIntent($intent->id));
        self::assertCount(1, $server->accepted);
        $sent = $server->accepted[0];
        self::assertInstanceOf(Email::class, $sent, 'Token mail still uses the unarchived Email path.');
        self::assertStringContainsString($token, (string) $sent->getTextBody(), 'The mail carries the link.');

        self::assertSame(204, $this->reset($client, $token)->getStatusCode());
        $gone = $this->reset($client, $token, 'another long passphrase');
        self::assertSame(self::GONE, $gone->getContent(false));

        $logs = '';
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        foreach ($handler->getRecords() as $record) {
            $logs .= $record->message . json_encode([$record->context, $record->extra]) . "\n";
        }
        self::assertStringContainsString('password_reset', $logs);

        foreach (['logs' => $logs, 'reset rows' => json_encode(self::db()->fetchAllAssociative('SELECT * FROM password_reset_request')), 'mail_intent rows' => json_encode(self::db()->fetchAllAssociative('SELECT * FROM mail_intent'))] as $channel => $text) {
            foreach ([$token, self::NEW_PASSWORD] as $secretValue) {
                self::assertStringNotContainsString($secretValue, (string) $text, $channel);
            }
        }
        self::assertStringNotContainsString('anna@example.org', $logs);
    }

    public function testDeletionCancelsAQueuedResetBeforeTheWorkerRunsEvenIfTheAddressIsReused(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $intent = $this->intent('password-reset');
        $requests = self::getContainer()->get(PasswordResetRequests::class);
        self::assertInstanceOf(PasswordResetRequest::class, $requests->byId($intent->recordId));
        self::signInAs($client, self::staff('admin@example.org'));

        self::assertSame(200, $client->request('POST', '/api/admin/users/' . $id . '/trash', ['headers' => ['Origin' => self::ORIGIN], 'json' => new \stdClass()])->getStatusCode());
        $response = $client->request('DELETE', '/api/admin/users/' . $id, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertSame(204, $response->getStatusCode());
        self::assertNull($requests->byId($intent->recordId), 'A request kept before deletion is not reused.');
        $erased = self::db()->fetchAssociative('SELECT status, failure_reason, payload, address FROM mail_intent WHERE id = ?', [$intent->id]);
        self::assertIsArray($erased);
        self::assertSame(['cancelled', null, null], [$erased['status'], $erased['failure_reason'], $erased['payload']]);
        self::assertStringStartsWith('anonymized:', $erased['address']);
        self::assertNotSame($id, self::staff('anna@example.org'));
        $server = new RecordingTransport();
        $worker = MailWorker::handler(self::getContainer(), $server);
        $worker(new SendMailIntent($intent->id));
        $worker(new SendMailIntent($intent->id));

        self::assertSame([], $server->accepted, 'Neither the deleted account nor its replacement receives the old link.');
        $afterWorker = self::db()->fetchAssociative('SELECT status, failure_reason, payload, address FROM mail_intent WHERE id = ?', [$intent->id]);
        self::assertSame($erased, $afterWorker, 'A stale envelope cannot change the erased mail or reach the new address holder.');
    }

    public function testAResetSetsThePasswordOnceEndsEverySessionAndEveryOtherLink(): void
    {
        $clock = new MutableClock();
        $client = $this->https($clock);
        $id = self::staff('anna@example.org');
        // A remembered sign-in must lose both credentials when the password is reset.
        $login = $client->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => self::credentials('anna@example.org', override: ['remember' => true])]);
        self::assertSame(200, $login->getStatusCode());
        $remembered = clone ($client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember') ?? throw new \LogicException('Missing test cookie.'));
        self::assertSame(200, $client->request('GET', '/api/me')->getStatusCode());
        $this->forgot($client, 'anna@example.org');
        $clock->advance(901);
        $this->forgot($client, 'anna@example.org');
        [$first, $second] = $this->tokensFromMails();

        $response = $this->reset($client, $second);

        self::assertSame(204, $response->getStatusCode());
        self::assertSame('', $response->getContent());
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
        $row = $this->account($id);
        self::assertSame(2, (int) $row['security_version']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]), 'A successful reset removes the old devices, not only their access.');
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify($row['password_hash'], PlainPassword::fromString(self::NEW_PASSWORD)));
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode(), 'The earlier session ends.');
        $client->getKernelBrowser()->getCookieJar()->clear();
        $client->getKernelBrowser()->getCookieJar()->set($remembered);
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode(), 'The remembered credential also ends.');
        self::assertSame(self::GONE, $this->reset($client, $first)->getContent(false), 'The other open link is dead.');
        self::assertSame(self::GONE, $this->reset($client, $second)->getContent(false), 'The used link is dead.');
        self::assertSame($row, $this->account($id));

        $notice = $this->mailRequest('password-reset-notice');
        self::assertSame(['staff', 'anna@example.org', ['accountOwnerId' => $id]], [$notice->role, $notice->address, $notice->fields]);
        $email = self::getContainer()->get(MailMessageBuilder::class)->build($this->intent('password-reset-notice'))->email;

        foreach ([(string) $email->getTextBody(), (string) $email->getHtmlBody(), (string) $email->getSubject()] as $part) {
            self::assertStringNotContainsString($id, $part);
            self::assertStringNotContainsString($second, $part);
            self::assertStringNotContainsString(self::NEW_PASSWORD, $part);
            self::assertDoesNotMatchRegularExpression('~https?://(?!example\.com/assets/brand/)|token~i', str_replace('https://www.w3.org', '', $part), 'No link, no token.');
        }
    }

    /** @return iterable<string, array{string}> */
    public static function deadLinks(): iterable
    {
        yield 'expired' => ["UPDATE password_reset_request SET expires_at = '2031-03-04 10:00:00'"];

        yield 'already used' => ["UPDATE password_reset_request SET used_at = '2031-03-04 09:00:00'"];

        yield 'security version moved on' => ['UPDATE app_user SET security_version = 2'];

        yield 'account deactivated' => ["UPDATE app_user SET status = 'deactivated'"];

        yield 'unknown token' => ["UPDATE password_reset_request SET token_hash = '" . str_repeat('0', 64) . "'"];
    }

    #[DataProvider('deadLinks')]
    public function testADeadLinkIsTheSame410AndChangesNothing(string $change): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        self::db()->executeStatement($change);
        $before = [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')];

        $response = $this->reset($client, $token);

        self::assertSame(self::GONE, $response->getContent(false));
        self::assertSame($before, [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')]);
        self::assertSame([], LeakedPasswordStub::$requested, 'A dead link never reaches the password check.');
    }

    public function testTheCheckAnswers204ForAUsableLinkAndChangesNothing(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        $before = [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')];

        for ($i = 0; $i < 3; ++$i) {
            $response = $this->check($client, ['token' => $token]);
            self::assertSame(204, $response->getStatusCode());
            self::assertSame('', $response->getContent());
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        }
        self::assertSame($before, [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')]);
        self::assertSame(204, $this->reset($client, $token)->getStatusCode(), 'The link is still usable after the checks.');
    }

    #[DataProvider('deadLinks')]
    public function testTheCheckAnswersADeadLinkWithTheNeutral410AndChangesNothing(string $change): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        self::db()->executeStatement($change);
        $before = [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')];

        $response = $this->check($client, ['token' => $token]);

        self::assertSame(410, $response->getStatusCode());
        self::assertSame(self::GONE, $response->getContent(false));
        self::assertSame($before, [$this->account($id), self::db()->fetchAssociative('SELECT * FROM password_reset_request')]);
    }

    /** @return iterable<string, array{array<string, mixed>, int}> */
    public static function badCheckBodies(): iterable
    {
        yield 'no token' => [['token' => null], 410];

        yield 'number' => [['token' => 42], 410];

        yield 'too long' => [['token' => str_repeat('a', 44)], 410];

        yield 'another member' => [['token' => 'x', 'password' => 'secret secret'], 422];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('badCheckBodies')]
    public function testTheCheckRefusesMalformedRequests(array $body, int $status): void
    {
        self::assertSame($status, $this->check($this->https(), $body)->getStatusCode());
    }

    public function testTheCheckNeedsAnOriginAndHasABudgetOfItsOwn(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();

        $client->request('POST', '/api/password/check', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $token]]);
        self::assertResponseStatusCodeSame(403, 'No origin, no request (R-95-38).');

        for ($i = 1; $i <= 30; ++$i) {
            self::assertSame(204, $this->check($client, ['token' => $token])->getStatusCode(), 'Attempt ' . $i);
        }
        $response = $this->check($client, ['token' => $token]);

        self::assertSame([429, 'rate_limited'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
        self::assertNotSame(429, $this->reset($client, str_repeat('x', 43))->getStatusCode(), 'The checks left the redemption budget untouched.');
        self::assertSame(204, $this->check($client, ['token' => $token], '198.51.100.99')->getStatusCode(), 'Another client is not affected.');
    }

    public function testAnInvitationTokenCannotResetAPassword(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        self::db()->executeStatement("UPDATE app_user SET status = 'active', password_hash = 'kept-hash' WHERE id = ?", [$id]);

        self::assertSame(self::GONE, $this->reset($client, $token)->getContent(false));
        self::assertSame(['active', 'kept-hash', 1], [$this->account($id)['status'], $this->account($id)['password_hash'], (int) $this->account($id)['security_version']]);
        self::assertNull(self::db()->fetchOne('SELECT accepted_at FROM invitation'));
    }

    public function testACooldownHoldsBackTheSecondLinkAndTheThirdRequestNotifiesTheSystemRecipients(): void
    {
        $clock = new MutableClock();
        $client = $this->https($clock);
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::staff('anna@example.org');

        foreach ([1, 2, 3] as $request) {
            self::assertSame(202, $this->forgot($client, 'anna@example.org')->getStatusCode());
            self::assertSame(1, $this->mails('password-reset'), 'Request ' . $request);
            self::assertSame($request < 3 ? 0 : 1, $this->mails('password-reset-requests'), 'Request ' . $request);
        }
        $notice = $this->mailRequest('password-reset-requests');
        self::assertSame(['system', 'canary-system-recipient@internal.invalid', ['account' => 'anna@example.org']], [$notice->role, $notice->address, $notice->fields]);

        $response = $this->forgot($client, 'anna@example.org');
        self::assertSame([429, 'rate_limited'], [$response->getStatusCode(), $response->toArray(false)['code']], 'Three requests per address and hour.');

        $clock->advance(3600);
        // Two mails wait; room for one more: the repeated notice is already queued and takes no room, so the link fits.
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 3');
        self::assertSame(202, $this->forgot($client, 'anna@example.org')->getStatusCode());
        self::assertSame([2, 1], [$this->mails('password-reset'), $this->mails('password-reset-requests')], 'After the cooldown a new link; one notice per day.');
    }

    public function testAFullQueueSkipsOnlyTheNoticeOfAReset(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');

        self::assertSame(204, $this->reset($client, $token)->getStatusCode());

        self::assertSame([2, 0], [(int) $this->account($id)['security_version'], $this->mails('password-reset-notice')], 'The reset holds; the notice is left out.');
        self::assertNotNull(self::db()->fetchOne('SELECT used_at FROM password_reset_request'));
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        self::assertTrue($handler->hasWarningThatContains('Password reset notice not queued'));
    }

    public function testAMailQueuedByAnotherProducerBeforeTheAdmissionLockIsCounted(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 2');
        // A fresh kernel, so the lock store can be replaced before its first use.
        $client = $this->https();
        $client->getKernelBrowser()->disableReboot();
        // Another producer (a contact request) held the admission lock just before and queued the last free place.
        $store = new InterferingLockStore(QueueBacklog::ADMISSION_LOCK, static function (): void {
            MailWorker::queue(self::getContainer(), 'office@example.com');
            self::getContainer()->get(EntityManagerInterface::class)->flush();
        });
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory($store));

        self::assertSame(204, $this->reset($client, $token)->getStatusCode());

        self::assertSame(1, $store->acquired);
        self::assertSame([2, 0, 2], [(int) $this->account($id)['security_version'], $this->mails('password-reset-notice'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    public function testAPasswordOutsideTheRulesOrAnOutageLeavesTheLinkUsable(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        // A fresh kernel, so the hasher can be replaced before its first use.
        $client = $this->https();
        $client->getKernelBrowser()->disableReboot();
        $hasher = new SpyPasswordHasher();
        self::getContainer()->set(PasswordHasher::class, $hasher);

        $response = $this->reset($client, $token, str_repeat('p', 129));
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'password', 'code' => 'too_long']], $response->toArray(false)['violations']);
        self::assertSame([0, []], [$hasher->hashed, LeakedPasswordStub::$requested], 'Neither hashed nor sent anywhere.');

        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout(), LeakedPasswordStub::timeout()];
        $response = $this->reset($client, $token);
        self::assertSame([422, 'password_check_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertSame([null, 1], [self::db()->fetchOne('SELECT used_at FROM password_reset_request'), (int) $this->account($id)['security_version']]);

        self::assertSame(204, $this->reset($client, $token)->getStatusCode(), 'The same link works once the service answers.');
    }

    public function testABrokenLimiterStoreRefusesBothEndpointsWith503(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        $client = $this->https();
        $client->getKernelBrowser()->disableReboot();
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::READS));

        foreach ([$this->forgot($client, 'anna@example.org'), $this->reset($client, $token)] as $response) {
            self::assertSame([503, 'store_unavailable'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        }
        self::assertSame([1, null], [$this->mails('password-reset'), self::db()->fetchOne('SELECT used_at FROM password_reset_request')]);
    }

    public function testEachClientHasItsBudgets(): void
    {
        $client = $this->https();

        for ($i = 1; $i <= 10; ++$i) {
            self::assertSame(202, $this->forgot($client, 'person' . $i . '@example.org')->getStatusCode());
        }
        self::assertSame(429, $this->forgot($client, 'person11@example.org')->getStatusCode(), 'Ten forgot requests per client and hour.');

        for ($i = 1; $i <= 5; ++$i) {
            self::assertSame(410, $this->reset($client, str_repeat('x', 43))->getStatusCode());
        }
        $response = $this->reset($client, str_repeat('x', 43));
        self::assertSame([429, 'rate_limited'], [$response->getStatusCode(), $response->toArray(false)['code']], 'Five redemptions per client and hour.');
        self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
        self::assertSame(410, $this->reset($client, str_repeat('x', 43), ip: '198.51.100.99')->getStatusCode(), 'Another client is not affected.');
    }

    /** @return iterable<string, array{string, string, int, string}> */
    public static function guardFailures(): iterable
    {
        yield 'forgot honeypot' => ['forgot', 'honeypot', 202, ''];

        yield 'reset honeypot' => ['reset', 'honeypot', 202, ''];

        yield 'forgot with a login form token' => ['forgot', 'login token', 422, 'token_invalid'];

        yield 'reset with a forgot form token' => ['reset', 'forgot token', 422, 'token_invalid'];

        yield 'forgot with another member' => ['forgot', 'member', 422, 'invalid_request'];

        yield 'reset with another member' => ['reset', 'member', 422, 'invalid_request'];
    }

    #[DataProvider('guardFailures')]
    public function testMembersHoneypotAndFormTokenComeFirst(string $endpoint, string $case, int $status, string $code): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->forgot($client, 'anna@example.org');
        $token = $this->tokenFromMail();
        $override = match ($case) {
            'honeypot'     => ['hp' => 'filled'],
            'login token'  => self::forge(self::now(), self::now(), 'login'),
            'forgot token' => self::forge(self::now(), self::now(), 'forgot'),
            default        => ['userId' => $id],
        };
        $before = $this->rows();

        $response = 'forgot' === $endpoint ? $this->forgot($client, 'anna@example.org', $override) : $this->reset($client, $token, override: $override);

        self::assertSame($status, $response->getStatusCode());
        self::assertSame($code, 202 === $status ? $response->getContent() : $response->toArray(false)['code']);
        self::assertSame($before, $this->rows(), 'Nothing changed.');
        self::assertSame([], LeakedPasswordStub::$requested);
    }

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (User::LOCALES as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testTheThreeMailsExistInEveryAdminLanguage(string $locale): void
    {
        $this->https();
        $container = self::getContainer();
        $branding = new BrandingSnapshot('Example Site', 'en', User::LOCALES, '#112233');
        $link = 'https://example.com/admin/reset-password?token=' . str_repeat('t', 43);
        $subjects = [];

        foreach (['password-reset' => ['link' => $link], 'password-reset-notice' => [], 'password-reset-requests' => ['account' => 'anna@example.org']] as $occasion => $fields) {
            $queued = 'password-reset' === $occasion ? ['link' => $container->get(FieldSealer::class)->seal($link)] : $fields;
            $intent = MailWorker::intent($container, MailWorker::queue($container, 'anna@example.org', 'staff', $queued, null, $locale, $occasion, $branding));
            $email = $container->get(MailMessageBuilder::class)->build($intent)->email;
            $subjects[] = (string) $email->getSubject();

            foreach ([(string) $email->getTextBody(), str_replace('<wbr>', '', (string) $email->getHtmlBody())] as $part) {
                self::assertStringContainsString('Example Site', $part);

                foreach ($fields as $value) {
                    self::assertStringContainsString($value, $part, $occasion . ' carries its field.');
                }
            }
            $intents = self::getContainer()->get(EntityManagerInterface::class);
            $intents->remove($intent);
            $intents->flush();
        }
        self::assertCount(3, array_unique($subjects));

        foreach (['account-confirm', 'account-exists', 'account-exists-staff', 'account-closed'] as $occasion) {
            $fields = \in_array(
                $occasion,
                [
                    'account-exists-staff',
                    'account-closed',
                ],
                true
            ) ? [] : [
                'link'      => $container->get(FieldSealer::class)->seal('https://example.com/' . $locale . '/account-test'),
                'expiresAt' => '06.03.2031 10:00',
            ];
            $rendered = $container->get(MailMessageBuilder::class)->render(new NotificationRequest(
                $occasion,
                'preview',
                'customer',
                'customer@example.org',
                $locale,
                $branding,
                $fields
            ));
            self::assertStringEndsWith(' – Example Site', $rendered['subject']);
            self::assertStringContainsString('Example Site', $rendered['text']);
            self::assertStringContainsString('Example Site', $rendered['html']);
            self::assertStringNotContainsString('sealed:v1:', $rendered['html']);
            self::assertSame(
                \in_array(
                    $occasion,
                    [
                        'account-exists-staff',
                        'account-closed',
                    ],
                    true
                ) ? 0 : 1,
                substr_count(
                    $rendered['html'],
                    'class="mail-button"'
                )
            );
            self::assertFalse(\App\Core\Mail\Application\BusinessMailKinds::retainsContent($occasion));

            if (!\in_array($occasion, ['account-exists-staff', 'account-closed'], true)) {
                self::assertStringContainsString('https://example.com/' . $locale . '/account-test', $rendered['text']);
                self::assertStringContainsString('https://example.com/' . $locale . '/account-test', str_replace('<wbr>', '', $rendered['html']));
            }
        }
        $customerNotice = $container->get(MailMessageBuilder::class)->render(new NotificationRequest(
            'password-reset-notice',
            'preview',
            'customer',
            'customer@example.org',
            $locale,
            $branding,
            ['customerOnly' => '1']
        ));
        self::assertStringNotContainsString('customerOnly', $customerNotice['text']);
        self::assertNotSame(
            $container->get(MailMessageBuilder::class)->render(new NotificationRequest(
                'password-reset-notice',
                'preview',
                'staff',
                'staff@example.org',
                $locale,
                $branding
            ))['text'],
            $customerNotice['text']
        );

        if ('it' === $locale) {
            self::assertSame([
                'Reimpostazione della password – Example Site',
                'La Sua password è stata reimpostata – Example Site',
                'Richieste ripetute di reimpostazione della password – Example Site',
            ], $subjects);
        } else {
            self::assertSame('en' === $locale, str_starts_with($subjects[0], 'Reset your password'), 'Translated for ' . $locale . '.');
        }
    }

    /** @return iterable<string, array{\Closure(FieldSealer): string}> */
    public static function linksThatCannotBeOpened(): iterable
    {
        $link = 'https://example.com/admin/reset-password?token=' . str_repeat('t', 43);

        yield 'sealed with another key' => [static fn (FieldSealer $sealer): string => new SodiumFieldSealer(base64_encode(str_repeat('r', 32)), '', 'prod')->seal($link)];

        // A character inside the ciphertext, never one of the last two (their spare bits can leave the bytes unchanged),
        // and always a different one: random sealing must not decide whether the data is tampered with (#396).
        yield 'tampered' => [
            static function (FieldSealer $sealer) use ($link): string {
                $sealed = $sealer->seal($link);
                $at = \strlen($sealed) - 3;

                return substr($sealed, 0, $at) . ('A' === $sealed[$at] ? 'B' : 'A') . substr($sealed, $at + 1);
            },
        ];

        yield 'not sealed' => [static fn (FieldSealer $sealer): string => $link];
    }

    /** @param \Closure(FieldSealer): string $field */
    #[DataProvider('linksThatCannotBeOpened')]
    public function testALinkThatCannotBeOpenedFailsTheMailAndNeverSendsGarbage(\Closure $field): void
    {
        $this->https();
        $container = self::getContainer();
        $id = self::staff('anna@example.org');
        $user = $container->get(Users::class)->byId($id);
        self::assertInstanceOf(User::class, $user);
        $now = $container->get(Clock::class)->now();
        $container->get(PasswordResetRequests::class)->add(PasswordResetRequest::issue(MailWorker::RECORD_ID, $user, 'fixture-token-hash', $now->modify('+1 hour'), $now));
        $container->get(EntityManagerInterface::class)->flush();
        $message = MailWorker::queue($container, 'anna@example.org', 'staff', ['link' => $field($container->get(FieldSealer::class))], null, 'en', 'password-reset', new BrandingSnapshot('Example Site', 'en', User::LOCALES));
        MailWorker::settings($container);
        $server = new RecordingTransport();
        $handler = MailWorker::handler($container, $server);

        foreach ([RecoverableMessageHandlingException::class, RecoverableMessageHandlingException::class, UnrecoverableMessageHandlingException::class] as $expected) {
            try {
                $handler($message);
                self::fail('The mail must be rejected.');
            } catch (RecoverableMessageHandlingException|UnrecoverableMessageHandlingException $exception) {
                self::assertInstanceOf($expected, $exception);
            }
        }

        $intent = MailWorker::intent($container, $message);
        self::assertSame([MailIntentStatus::Failed, 'payload_invalid'], [$intent->status(), $intent->failureReason()]);
        self::assertSame([], $server->accepted, 'Nothing reached the server.');
    }

    public function testTheMigratedTableMatchesTheXmlMapping(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaManager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(PasswordResetRequest::class)])->getTable('password_reset_request');
        $actual = $schemaManager->introspectTableByUnquotedName('password_reset_request');

        self::assertTrue($schemaManager->createComparator()->compareTables($actual, $expected)->isEmpty(), 'The migrated table password_reset_request differs from the mapping.');
        self::assertSame(3600, LinkPurpose::Reset->lifetime());
    }

    private function https(?MutableClock $clock = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);

        if ($clock instanceof MutableClock) {
            $client->getKernelBrowser()->disableReboot();
            self::getContainer()->set(Clock::class, $clock);
        }
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /**
     * @param array<string, mixed>  $override
     * @param array<string, string> $headers
     */
    private function forgot(Client $client, mixed $email, array $override = [], array $headers = [], string $ip = '198.51.100.10'): ResponseInterface
    {
        $now = self::now();

        return $client->request('POST', '/api/password/forgot', ['headers' => $headers + ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $override + ['email' => $email, 'hp' => ''] + self::forge($now, $now, 'forgot')]);
    }

    /** @param array<string, mixed> $override */
    private function reset(Client $client, mixed $token, string $password = self::NEW_PASSWORD, array $override = [], string $ip = '198.51.100.10'): ResponseInterface
    {
        $now = self::now();

        return $client->request('POST', '/api/password/reset', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $override + ['token' => $token, 'password' => $password, 'hp' => ''] + self::forge($now, $now, 'reset')]);
    }

    /** @param array<string, mixed> $body */
    private function check(Client $client, array $body, string $ip = '198.51.100.10'): ResponseInterface
    {
        return $client->request('POST', '/api/password/check', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $body]);
    }

    private function intent(string $occasion): MailIntent
    {
        $intents = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findBy(['occasion' => $occasion], ['createdAt' => 'ASC']);
        self::assertCount(1, $intents);

        return $intents[0];
    }

    private function mailRequest(string $occasion): NotificationRequest
    {
        $payload = $this->intent($occasion)->payload();
        self::assertIsArray($payload);
        self::assertIsArray($payload['request']);

        return NotificationRequest::fromArray($payload['request']);
    }

    private function tokenFromMail(): string
    {
        return $this->tokensFromMails()[0];
    }

    /** @return non-empty-list<string> the raw tokens of the queued reset mails, oldest first */
    private function tokensFromMails(): array
    {
        $tokens = [];

        $sealer = self::getContainer()->get(FieldSealer::class);

        foreach (self::db()->fetchFirstColumn("SELECT payload FROM mail_intent WHERE occasion = 'password-reset' ORDER BY created_at, id") as $payload) {
            $link = json_decode((string) $payload, true)['request']['fields']['link'] ?? null;

            if (\is_string($link) && 1 === preg_match('~\?token=([A-Za-z0-9_-]{43})$~', $sealer->open($link), $match)) {
                $tokens[] = $match[1];
            }
        }

        return [] !== $tokens ? $tokens : self::fail('No reset mail carries a link.');
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function rows(): array
    {
        $rows = [];

        foreach (['app_user', 'password_reset_request', 'mail_intent'] as $table) {
            $rows[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id');
        }

        return $rows;
    }

    private function mails(string $occasion): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE occasion = ?', [$occasion]);
    }

    /** @return array<string, mixed> */
    private function account(string $id): array
    {
        $row = self::db()->fetchAssociative('SELECT status, password_hash, security_version FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);

        return $row;
    }

    /**
     * Replaces the lock store, the accounts, the reset requests, the transaction, the queue budget and the dispatcher with recording ones.
     *
     * @param \ArrayObject<int, string> $trace
     */
    private function traceSteps(\ArrayObject $trace): void
    {
        $container = self::getContainer();
        $container->set('app.limiter_lock_factory', new LockFactory(new readonly class($trace) implements PersistingStoreInterface {
            private InMemoryStore $store;

            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private \ArrayObject $trace)
            {
                $this->store = new InMemoryStore();
            }

            public function save(Key $key): void
            {
                $name = (string) preg_replace('~^(user|forgot)-[^_]*$~', 'account', (string) preg_replace('~-[0-9a-f]{64}$|-[0-9a-f-]{36}$~', '', (string) $key));
                $this->trace->append('lock ' . ('forgot' === $name || 'user' === $name ? 'account' : $name));
                $this->store->save($key);
            }

            public function delete(Key $key): void
            {
                $this->store->delete($key);
            }

            public function exists(Key $key): bool
            {
                return $this->store->exists($key);
            }

            public function putOffExpiration(Key $key, float $ttl): void
            {
                $this->store->putOffExpiration($key, $ttl);
            }
        }));
        $requests = new DoctrinePasswordResetRequests($container->get(EntityManagerInterface::class));
        $container->set(PasswordResetRequests::class, new readonly class($requests, $trace) implements PasswordResetRequests {
            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private PasswordResetRequests $inner, private \ArrayObject $trace)
            {
            }

            public function add(PasswordResetRequest $request): void
            {
                $this->inner->add($request);
            }

            public function mailRecordIds(string $userId): iterable
            {
                return $this->inner->mailRecordIds($userId);
            }

            public function save(PasswordResetRequest $request): void
            {
                $this->inner->save($request);
            }

            public function byTokenHash(string $tokenHash): ?PasswordResetRequest
            {
                return $this->inner->byTokenHash($tokenHash);
            }

            public function byId(string $id): ?PasswordResetRequest
            {
                return $this->inner->byId($id);
            }

            public function deleteFor(string $userId): void
            {
                $this->inner->deleteFor($userId);
            }

            public function invalidateFor(string $userId, \DateTimeImmutable $at): void
            {
                $this->inner->invalidateFor($userId, $at);
            }

            public function requestedSince(string $userId, \DateTimeImmutable $since): bool
            {
                $this->trace->append('requestedSince');

                return $this->inner->requestedSince($userId, $since);
            }
        });
        $transaction = new DoctrineTransaction($container->get(EntityManagerInterface::class));
        $container->set(Transaction::class, new readonly class($transaction, $trace) implements Transaction {
            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private Transaction $inner, private \ArrayObject $trace)
            {
            }

            public function run(callable $work): mixed
            {
                $this->trace->append('transaction');

                return $this->inner->run($work);
            }

            public function runWriting(callable $work): mixed
            {
                $this->trace->append('transaction');

                return $this->inner->runWriting($work);
            }

            public function afterCommit(callable $callback): void
            {
                $this->inner->afterCommit($callback);
            }
        });
        $settings = new SettingsAntiSpam($container->get(SiteRepository::class));
        $container->set(AntiSpamSettings::class, new readonly class($settings, $trace) implements AntiSpamSettings {
            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private AntiSpamSettings $inner, private \ArrayObject $trace)
            {
            }

            public function challenge(): string
            {
                return $this->inner->challenge();
            }

            public function spamWords(): array
            {
                return $this->inner->spamWords();
            }

            public function intakePerHour(): int
            {
                return $this->inner->intakePerHour();
            }

            public function queueMax(): int
            {
                $this->trace->append('queue budget');

                return $this->inner->queueMax();
            }
        });
        // A stubbed mailer (R-95-15): the structure is observed, never the time.
        $container->set(MailDispatcher::class, new readonly class($trace) implements MailDispatcher {
            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private \ArrayObject $trace)
            {
            }

            public function dispatch(NotificationRequest $request): string
            {
                $this->trace->append('dispatch ' . $request->occasion . ' ' . $request->address);

                return 'stub';
            }

            public function cancelQueued(string $occasion, array $recordIds, string $reason): void
            {
                throw new \LogicException('Cancellation is outside this test.');
            }

            public function isNew(NotificationRequest $request): bool
            {
                $this->trace->append('dispatch check ' . $request->occasion);

                return true;
            }
        });
        $users = new DoctrineUsers($container->get(EntityManagerInterface::class));
        $container->set(Users::class, new readonly class($users, $trace) implements Users {
            /** @param \ArrayObject<int, string> $trace */
            public function __construct(private Users $inner, private \ArrayObject $trace)
            {
            }

            public function add(User $user): void
            {
                $this->inner->add($user);
            }

            public function save(User $user): void
            {
                $this->inner->save($user);
            }

            public function remove(User $user): void
            {
                $this->inner->remove($user);
            }

            public function byEmail(EmailAddress $email): ?User
            {
                $this->trace->append('byEmail');

                return $this->inner->byEmail($email);
            }

            public function byId(string $id): ?User
            {
                $this->trace->append('byId');

                return $this->inner->byId($id);
            }

            public function all(): array
            {
                return $this->inner->all();
            }

            public function activeAdmins(): array
            {
                return $this->inner->activeAdmins();
            }
        });
    }

}
