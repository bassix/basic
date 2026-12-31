<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use ApiPlatform\Metadata\Get;
use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\AdministerMailAccount;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountUnavailable;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SmtpConnectionVerifier;
use App\Core\Mail\Application\VerifyMailAccountSmtp;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Crypto\SodiumMailCredentialVault;
use App\Core\Mail\Infrastructure\Persistence\DoctrineMailAccounts;
use App\Core\Mail\Infrastructure\Transport\AccountMailTransportFactory;
use App\Core\Mail\Presentation\Api\MailAccountAdminState;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\FixedClock;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class MailAccountAdminTest extends ApiTestCase
{
    use StaffAccounts;
    private const string URL = '/api/admin/mail-account';
    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAccountPersistsOnlyCiphertextAndWriteNeverEchoesPassword(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $default = $admin->request('GET', self::URL);
        self::assertSame(200, $default->getStatusCode());
        self::assertSame('Primary mailbox', $default->toArray()['label']);
        self::assertSame(0, $default->toArray()['version']);
        self::assertSame(['mode' => 'dev', 'route' => 'sink', 'newsletterBlockedReason' => 'no_account'], $default->toArray()['runtime']);
        $secret = 'canary-super-secret-credential';
        $saved = $this->send($admin, 'PUT', $this->payload(0, $secret));
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertStringNotContainsString($secret, $saved->getContent(false));
        self::assertGreaterThan(0, $saved->toArray()['version']);
        self::assertTrue($saved->toArray()['smtp']['hasPassword']);
        $cipher = self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']);
        self::assertIsString($cipher);
        self::assertStringStartsWith('v1:', $cipher);
        self::assertStringNotContainsString($secret, $cipher);
        $journal = self::getContainer()->get(Connection::class)->fetchOne('SELECT journal FROM mail_account WHERE id = ?', ['active']);
        self::assertStringNotContainsString($secret, (string) $journal);
        self::assertStringContainsString('smtp.password', (string) $journal);

        $body = $this->payload($saved->toArray()['version']);
        unset($body['smtp']['password']);
        $preserved = $this->send($admin, 'PUT', $body);
        self::assertSame(200, $preserved->getStatusCode(), $preserved->getContent(false));
        self::assertSame($cipher, self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']));

        $clear = $this->payload($preserved->toArray()['version'], '');
        $cleared = $this->send($admin, 'PUT', $clear);
        self::assertSame(200, $cleared->getStatusCode(), $cleared->getContent(false));
        self::assertFalse($cleared->toArray()['smtp']['hasPassword']);
        self::assertArrayNotHasKey('password', $admin->request('GET', self::URL)->toArray()['smtp']);
        self::assertNull(self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']));
    }

    public function testUnreadablePasswordCanBeReplacedWithoutReturningCiphertext(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $saved = $this->send($admin, 'PUT', $this->payload(0, 'canary-old'))->toArray();
        self::db()->update('mail_account', ['smtp_password' => 'canary-damaged-box'], ['id' => 'active']);
        $detail = $admin->request('GET', self::URL);
        self::assertTrue($detail->toArray()['smtp']['hasPassword']);
        self::assertNull($detail->toArray()['smtp']['password']);
        self::assertStringNotContainsString('canary-damaged-box', $detail->getContent());
        self::assertSame(200, $this->send($admin, 'PUT', $this->payload($saved['version'], 'canary-new'))->getStatusCode());
        self::assertSame('canary-new', $admin->request('GET', self::URL)->toArray()['smtp']['password']);
    }

    public function testOnlyAdminAccountDetailReturnsCredentials(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $admin->disableReboot();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $secrets = ['smtp' => 'canary-smtp-2134', 'imap' => 'canary-imap-2134'];
        $payload = $this->payload(0, $secrets['smtp']);
        $payload['imap'] = [...$payload['imap'], 'host' => 'mailer', 'username' => 'reader', 'password' => $secrets['imap']];
        $initial = $this->send($admin, 'PUT', $payload);
        self::assertSame(200, $initial->getStatusCode(), $initial->getContent(false));
        $detail = $admin->request('GET', self::URL);
        self::assertSame(200, $detail->getStatusCode());
        self::assertStringContainsString('no-store', implode(',', $detail->getHeaders()['cache-control']));
        $channels = [json_encode($detail->getHeaders()), $initial->getContent()];

        foreach ($secrets as $protocol => $secret) {
            self::assertSame($secret, $detail->toArray()[$protocol]['password'] ?? null);
            self::assertSame(1, substr_count($detail->getContent(), $secret));
        }
        // Exercise the field guard independently of today's catalogue, which grants read and write together.
        $reader = self::createStub(Security::class);
        $reader->method('isGranted')->willReturnCallback(static fn (string $action): bool => 'mail.accounts.read' === $action);
        $state = new MailAccountAdminState(self::getContainer()->get(AdministerMailAccount::class), $reader);
        $channels[] = json_encode($state->provide(new Get(), context: ['request' => Request::create(self::URL)]));
        $channels[] = json_encode(self::db()->fetchAssociative('SELECT smtp_password, imap_password, journal FROM mail_account WHERE id = ?', ['active']));
        $openApi = file_get_contents(__DIR__ . '/../../../../docs/api/openapi.json');
        self::assertIsString($openApi);
        $channels[] = $openApi;
        $stale = $this->send($admin, 'PUT', $payload);
        self::assertSame(409, $stale->getStatusCode(), $stale->getContent(false));

        $channels[] = $stale->getContent(false);
        $invalid = $this->send($admin, 'PUT', [...$payload, 'label' => '']);
        self::assertSame(422, $invalid->getStatusCode());
        $channels[] = $invalid->getContent(false);
        $channels[] = $admin->request('GET', self::URL . '?view=status')->getContent();

        foreach ($handler->getRecords() as $record) {
            $channels[] = $record->message . json_encode([$record->context, $record->extra]);
        }

        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container, role: 'admin-test', fields: ['message' => 'Synthetic export.'], occasion: 'mail-account-test');
        MailWorker::handler($container, new RecordingTransport())($message);
        $intent = MailWorker::intent($container, $message);
        $snapshots = $container->get(MailSnapshotStore::class);
        $export = '/api/admin/outbox/' . $intent->id . '/eml';

        try {
            $channels = [...$channels, ...$this->otherChannels($admin, $export)];
        } finally {
            $snapshots->delete($intent);
        }

        foreach ($secrets as $secret) {
            foreach (CanaryOperator::variants($secret) as $variant) {
                self::assertStringNotContainsString($variant, implode("\n", $channels));
            }
        }

        foreach (['verify-smtp', 'verify-imap'] as $action) {
            self::assertSame(401, $this->client()->request('POST', self::URL . '/' . $action, ['headers' => ['Origin' => self::ORIGIN], 'json' => ['version' => 1]])->getStatusCode());
        }
    }

    public function testAdminVerificationKeepsCopyExplicitAndTestRecipientsStayOnExistingRoutes(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $admin->disableReboot();
        $smtp = self::createMock(SmtpConnectionVerifier::class);
        $smtp->expects(self::exactly(2))->method('verify')->with('mailer', 1025, 'none', 'owner@example.invalid', 'synthetic-secret')->willReturnOnConsecutiveCalls(
            ['stages' => [], 'errorCode' => 'connection_failed'],
            ['stages' => [], 'errorCode' => null],
        );
        self::getContainer()->set(SmtpConnectionVerifier::class, $smtp);
        $fixture = ['MAIL_TEST_SMTP_HOST' => 'mailer', 'MAIL_TEST_SMTP_PORT' => '1025', 'MAIL_TEST_SMTP_ENCRYPTION' => 'none', 'MAIL_TEST_SMTP_USERS' => 'owner@example.invalid,writer@example.invalid,desk@example.invalid'];
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev', ...$fixture]);
        self::getContainer()->set(MailRoutePolicy::class, $route);
        new SeedSinkMailAccount(self::getContainer()->get(MailAccounts::class), self::getContainer()->get(VerifyMailAccountSmtp::class), $route, new FixedClock(), self::getContainer()->get(MailCredentialVault::class), 'smtp://owner%40example.invalid:synthetic-secret@mailer:1025', fixture: $fixture)->seed();
        $initial = $admin->request('GET', self::URL)->toArray();
        self::assertSame('owner@example.invalid', $initial['smtp']['username']);
        self::assertFalse($initial['smtp']['verified']);
        self::assertFalse($initial['imap']['verified']);
        self::assertSame('none', $initial['copyMode']);
        $imap = self::createMock(SentMailbox::class);
        $imap->expects(self::once())->method('verify')->willReturn(new SentMailboxFolders(['INBOX', 'Sent'], 'Sent', null));
        self::getContainer()->set(SentMailbox::class, $imap);
        $payload = $this->payload($initial['version']);
        $payload['smtp'] = [...$payload['smtp'], 'host' => 'mailer', 'port' => 1025, 'username' => 'owner@example.invalid'];
        $payload['imap'] = ['host' => 'mailer', 'port' => 143, 'encryption' => 'none', 'username' => 'owner@example.invalid', 'password' => 'synthetic-secret'];
        $saved = $this->send($admin, 'PUT', $payload)->toArray();
        self::assertFalse($saved['imap']['verified']);

        foreach (['verify-smtp', 'verify-imap'] as $action) {
            $result = $admin->request('POST', self::URL . '/' . $action, ['headers' => ['Origin' => self::ORIGIN], 'json' => ['version' => $saved['version']]])->toArray();
            self::assertTrue($result['verified']);
            self::assertArrayNotHasKey('password', $result['account']['smtp']);
            self::assertArrayNotHasKey('password', $result['account']['imap']);
            self::assertSame('none', $result['account']['copyMode']);

            if ('verify-imap' === $action) {
                self::assertArrayHasKey('canAppend', $result);
                self::assertNull($result['canAppend'], 'LOGIN/LIST does not prove append capability.');
                self::assertArrayHasKey('errorCode', $result);
                self::assertNull($result['errorCode']);
            }
            $saved = $result['account'];
        }
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\OperatorSeeder::class)->seed();
        $operator = self::getContainer()->get(\App\Core\Site\Application\AdministerOperator::class);
        $routes = ['contactRecipients' => ['desk@example.invalid'], 'systemRecipients' => ['owner@example.invalid'], 'moderationRecipients' => ['writer@example.invalid']];
        $operator->replace([...($operator->record() ?? []), ...$routes]);
        self::assertSame(['desk@example.invalid', 'owner@example.invalid', 'writer@example.invalid'], $admin->request('GET', self::URL . '/test-recipients')->toArray()['items']);

        foreach (['desk@example.invalid' => 202, 'arbitrary@example.invalid' => 422] as $recipient => $status) {
            self::assertSame($status, $admin->request('POST', self::URL . '/test-mail', ['headers' => ['Origin' => self::ORIGIN], 'json' => ['version' => $saved['version'], 'id' => \Symfony\Component\Uid\Uuid::v4()->toRfc4122(), 'recipient' => $recipient]])->getStatusCode());
        }
        self::assertSame(1, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_account'));
        self::assertSame(1, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    /**
     * Safe failures of the protocol actions (#1669): a missing or foreign Origin, a stale version and a profile without
     * setup rights change nothing, queue nothing and reach neither the SMTP verifier nor the IMAP mailbox.
     */
    public function testProtocolActionsRefuseForeignOriginsStaleVersionsAndOtherProfilesBeforeAnyConnection(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $admin->disableReboot();
        $smtp = self::createMock(SmtpConnectionVerifier::class);
        $smtp->expects(self::never())->method('verify');
        $imap = self::createMock(SentMailbox::class);
        $imap->expects(self::never())->method(self::anything());
        self::getContainer()->set(SmtpConnectionVerifier::class, $smtp);
        self::getContainer()->set(SentMailbox::class, $imap);
        $payload = $this->payload(0, 'synthetic-secret');
        $payload['imap'] = ['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'owner@example.invalid', 'password' => 'synthetic-secret'];
        $version = $this->send($admin, 'PUT', $payload)->toArray()['version'];
        // SMTP-ready without a verifier call, so a refused test mail can only be refused for its version.
        $accounts = self::getContainer()->get(MailAccounts::class);
        $ready = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $ready);
        $ready->verifySmtpAtVersion($version, $ready->smtpFingerprint());
        $accounts->save($ready);
        self::assertTrue($ready->smtpReady());
        $version = $ready->version();
        $test = ['version' => $version, 'id' => \Symfony\Component\Uid\Uuid::v4()->toRfc4122(), 'recipient' => 'desk@example.invalid'];

        foreach (['verify-smtp' => ['version' => $version], 'verify-imap' => ['version' => $version], 'test-mail' => $test] as $action => $body) {
            foreach ([[], ['Origin' => 'https://evil.invalid']] as $origin) {
                $refused = $admin->request('POST', self::URL . '/' . $action, ['headers' => $origin + ['Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
                self::assertSame(403, $refused->getStatusCode(), $action);
            }
            self::assertSame(409, $admin->request('POST', self::URL . '/' . $action, ['headers' => ['Origin' => self::ORIGIN], 'json' => ['version' => $version - 1] + $body])->getStatusCode(), $action);
        }

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            $other = $this->signedIn($profile, $profile->name . '@example.org');
            self::assertSame(403, $other->request('POST', self::URL . '/test-mail', ['headers' => ['Origin' => self::ORIGIN], 'json' => $test])->getStatusCode());
            self::assertSame(403, $other->request('GET', self::URL . '/test-mail/' . $test['id'])->getStatusCode());
        }
        $account = $admin->request('GET', self::URL)->toArray();
        self::assertSame($version, $account['version']);
        self::assertSame([false, 'none', ''], [$account['imap']['verified'], $account['copyMode'], $account['sentFolder']]);
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    /** @return iterable<string,array{bool,bool,?string}> */
    public static function newsletterStates(): iterable
    {
        yield 'ready' => [false, false, null];

        yield 'paused' => [true, false, 'communication_paused'];

        yield 'held' => [false, true, 'newsletter_held'];
    }

    #[DataProvider('newsletterStates')]
    public function testRuntimeReportsTheWebsiteSendingGate(bool $paused, bool $held, ?string $reason): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $now = new \DateTimeImmutable();
        $account = MailAccount::create('Synthetic', '', ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => '', 'password' => null], ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null], $now, 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        $account->updatePolicy(1, 'allowed', 'none', '', $paused, [], $now, 'admin');
        self::getContainer()->get(MailAccounts::class)->save($account);

        if ($held) {
            self::getContainer()->get(BulkMailHolds::class)->hold($now);
        }
        // The website offers the newsletter only with a public list (#1495); the seeded default list is one, so the offer follows the gate alone.
        self::getContainer()->get(DefaultNewsletterListSeeder::class)->seed();
        $runtime = $admin->request('GET', self::URL)->toArray()['runtime'];
        self::assertSame($reason, $runtime['newsletterBlockedReason']);
        $lists = $admin->request('GET', '/api/newsletter/lists');
        self::assertSame(null === $reason ? 200 : 404, $lists->getStatusCode());

        if (null === $reason) {
            self::assertTrue($lists->toArray()['available']);
        } else {
            self::assertArrayNotHasKey('lists', $lists->toArray(false));
        }
        self::assertArrayNotHasKey('lists', $runtime);
    }

    public function testVerificationActivatesWithoutDataAndTestMailQueuesPinnedIntent(): void
    {
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        $port = (int) substr(trim($portLine), 5);
        $previousServer = $_SERVER['MAIL_SINK_DSN'] ?? null;
        $previousEnv = $_ENV['MAIL_SINK_DSN'] ?? null;
        $previousProcess = getenv('MAIL_SINK_DSN');
        $_SERVER['MAIL_SINK_DSN'] = $_ENV['MAIL_SINK_DSN'] = 'smtp://127.0.0.1:' . $port;
        putenv('MAIL_SINK_DSN=smtp://127.0.0.1:' . $port);

        try {
            $admin = $this->signedIn(Profile::Admin);
            $payload = $this->payload(0);
            $payload['smtp']['host'] = '127.0.0.1';
            $payload['smtp']['port'] = $port;
            $payload['smtp']['username'] = '';
            $saved = $this->send($admin, 'PUT', $payload)->toArray();
            $verified = $admin->request('POST', self::URL . '/verify-smtp', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => json_encode(['version' => $saved['version']], JSON_THROW_ON_ERROR)]);
            self::assertSame(200, $verified->getStatusCode(), $verified->getContent(false));
            $verifiedBody = $verified->toArray();
            self::assertTrue($verifiedBody['verified'], json_encode($verifiedBody, JSON_THROW_ON_ERROR));
            self::assertTrue($verifiedBody['activated']);
            self::assertNull($verifiedBody['errorCode']);
            self::assertSame(['passed', 'passed', 'skipped', 'skipped', 'passed'], array_column($verifiedBody['stages'], 'status'));
            self::assertTrue($verifiedBody['account']['smtp']['verified']);
            self::assertSame(['mode' => 'dev', 'route' => 'sink'], $verifiedBody['account']['runtime']);
            $absent = $admin->request('GET', self::URL . '/test-mail/00000000-0000-4000-8000-000000000000');
            self::assertSame(200, $absent->getStatusCode());
            self::assertArrayHasKey('status', $absent->toArray());
            self::assertNull($absent->toArray()['status']);
            self::assertArrayNotHasKey('password', $verifiedBody['account']['smtp']);

            self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\OperatorSeeder::class)->seed();
            $recipientChoices = $admin->request('GET', '/api/admin/mail-account/test-recipients');
            self::assertSame(200, $recipientChoices->getStatusCode(), $recipientChoices->getContent(false));
            self::assertNotEmpty($recipientChoices->toArray()['items']);
            $recipient = $recipientChoices->toArray()['items'][0];
            $id = \Symfony\Component\Uid\Uuid::v4()->toRfc4122();
            $admin->getKernelBrowser()->catchExceptions(false);
            $queued = $admin->request('POST', self::URL . '/test-mail', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => json_encode(['version' => $verifiedBody['account']['version'], 'id' => $id, 'recipient' => $recipient], JSON_THROW_ON_ERROR)]);
            self::assertSame(202, $queued->getStatusCode(), $queued->getContent(false));
            $intent = $queued->toArray();
            self::assertSame('queued', $intent['status']);
            $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT transport_account_id, transport_account_version, transport_route, payload FROM mail_intent WHERE id = ?', [$intent['intentId']]);
            self::assertIsArray($row);
            self::assertSame('sink', $row['transport_route']);
            self::assertNull($row['transport_account_id']);
            self::assertNull($row['transport_account_version']);
            self::assertArrayNotHasKey('fromName', json_decode((string) $row['payload'], true, 16, JSON_THROW_ON_ERROR)['sender']);
            $status = $admin->request('GET', self::URL . '/test-mail/' . $id);
            self::assertSame(200, $status->getStatusCode(), $status->getContent(false));
            self::assertSame('queued', $status->toArray()['status']);
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringContainsString('COMMANDS=EHLO,RSET,QUIT', $commands);
            self::assertStringNotContainsString('DATA', $commands);

            $current = self::getContainer()->get(MailAccounts::class)->current();
            self::assertInstanceOf(MailAccount::class, $current);
            $oldTransportFingerprint = $current->smtpFingerprint();
            $oldPinned = MailIntent::queue('operator-notification', 'old-snapshot', 'operator', 'operator@example.org', [], new \DateTimeImmutable(), 'active', $current->version(), $oldTransportFingerprint);
            self::assertSame('active', $oldPinned->transportAccountId);
            $factory = new AccountMailTransportFactory(
                new \App\Core\Mail\Infrastructure\Transport\DsnMailTransportFactory(self::getContainer()->get(\App\Core\Shared\Application\MailConfiguration::class), self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class), self::getContainer()->get(\Psr\Log\LoggerInterface::class)),
                self::getContainer()->get(MailAccounts::class),
                self::getContainer()->get(MailCredentialVault::class),
                self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class),
                MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']),
            );
            self::assertInstanceOf(\Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport::class, $factory->transportFor($oldPinned));
            $display = $this->payload($verifiedBody['account']['version']);
            $display['smtp']['host'] = '127.0.0.1';
            $display['smtp']['port'] = $port;
            $display['smtp']['username'] = '';
            $display['fromName'] = 'Updated sender';
            $displayAccount = $this->send($admin, 'PUT', $display)->toArray();
            self::assertTrue($displayAccount['smtp']['verified']);
            self::assertInstanceOf(\Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport::class, $factory->transportFor($oldPinned));

            $edited = $this->payload($displayAccount['version']);
            $edited['smtp']['host'] = '127.0.0.1';
            $edited['smtp']['port'] = $port + 1;
            $edited['smtp']['username'] = '';
            $edited['fromName'] = 'Updated sender';
            $editedAccount = $this->send($admin, 'PUT', $edited)->toArray();
            self::assertTrue($editedAccount['smtp']['activated']);
            self::assertFalse($editedAccount['smtp']['verified']);
            self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
            $factory = new AccountMailTransportFactory(
                new \App\Core\Mail\Infrastructure\Transport\DsnMailTransportFactory(self::getContainer()->get(\App\Core\Shared\Application\MailConfiguration::class), self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class), self::getContainer()->get(\Psr\Log\LoggerInterface::class)),
                new DoctrineMailAccounts(self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)),
                self::getContainer()->get(MailCredentialVault::class),
                self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class),
                MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']),
            );
            $current = self::getContainer()->get(MailAccounts::class)->current();
            self::assertInstanceOf(MailAccount::class, $current);
            self::assertFalse($current->smtpReady());
            self::assertNotSame($current->smtpFingerprint(), $oldPinned->transportFingerprint);
            $request = new NotificationRequest('operator-notification', 'mail-test-record', 'operator', 'operator@example.org', 'en', new BrandingSnapshot('Basic', 'en', ['en']));
            $newId = self::getContainer()->get(MailDispatcher::class)->dispatch($request);
            $newRow = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT transport_account_id, transport_account_version, transport_route, payload FROM mail_intent WHERE id = ?', [$newId]);
            self::assertIsArray($newRow);
            self::assertSame('sink', $newRow['transport_route']);
            self::assertNull($newRow['transport_account_id']);
            self::assertNull($newRow['transport_account_version']);
            self::assertArrayNotHasKey('fromName', json_decode((string) $newRow['payload'], true, 16, JSON_THROW_ON_ERROR)['sender']);

            try {
                $factory->transportFor($oldPinned);
                self::fail('An edited unverified account must not fall back to the environment transport.');
            } catch (MailAccountUnavailable $exception) {
                self::assertSame('account_unverified', $exception->reason);
            }
            $current = self::getContainer()->get(MailAccounts::class)->current();
            self::assertInstanceOf(MailAccount::class, $current);
            $current->verifySmtpAtVersion($current->version(), $current->smtpFingerprint());
            self::getContainer()->get(MailAccounts::class)->save($current);

            try {
                $factory->transportFor($oldPinned);
                self::fail('An old transport fingerprint remains rejected after the new settings are verified.');
            } catch (MailAccountUnavailable $exception) {
                self::assertSame('account_unverified', $exception->reason);
            }
        } finally {
            if (null === $previousServer) {
                unset($_SERVER['MAIL_SINK_DSN']);
            } else {
                $_SERVER['MAIL_SINK_DSN'] = $previousServer;
            }

            if (null === $previousEnv) {
                unset($_ENV['MAIL_SINK_DSN']);
            } else {
                $_ENV['MAIL_SINK_DSN'] = $previousEnv;
            }
            putenv(false === $previousProcess ? 'MAIL_SINK_DSN' : 'MAIL_SINK_DSN=' . $previousProcess);
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }

    public function testCredentialRotationIsResumableAndDoesNotPrintSecrets(): void
    {
        $kernel = self::bootKernel();
        $oldKey = base64_encode(random_bytes(32));
        $oldVault = new SodiumMailCredentialVault($oldKey, null, 'prod');
        $smtpPassword = 'canary-rotate-smtp';
        $imapPassword = 'canary-rotate-imap';
        $smtp = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => $oldVault->seal($smtpPassword)];
        $imap = ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'imap', 'password' => $oldVault->seal($imapPassword)];
        $account = MailAccount::create('Mailbox', 'Sender', $smtp, $imap, new \DateTimeImmutable('2026-11-09T10:00:00Z'), 'admin');
        self::getContainer()->get(MailAccounts::class)->save($account);
        $path = tempnam(sys_get_temp_dir(), 'basic-mail-key-');
        self::assertIsString($path);

        try {
            self::assertNotFalse(file_put_contents($path, $oldKey));
            chmod($path, 0600);
            $tester = new CommandTester(new Application($kernel)->find('app:secrets:rotate'));
            self::assertSame(0, $tester->execute(['--previous-key-file' => $path], ['interactive' => false]), $tester->getDisplay());
            self::assertStringNotContainsString($smtpPassword, $tester->getDisplay());
            self::assertStringNotContainsString($imapPassword, $tester->getDisplay());
            $rotated = self::getContainer()->get(MailAccounts::class)->current();
            self::assertInstanceOf(MailAccount::class, $rotated);
            $vault = self::getContainer()->get(MailCredentialVault::class);
            self::assertSame($smtpPassword, $vault->open($rotated->ciphertexts()['smtp'] ?? ''));
            self::assertSame($imapPassword, $vault->open($rotated->ciphertexts()['imap'] ?? ''));
            self::assertStringContainsString('system:secrets-rotation', (string) self::getContainer()->get(Connection::class)->fetchOne('SELECT journal FROM mail_account WHERE id = ?', ['active']));
        } finally {
            unlink($path);
        }
    }

    public function testRotationNeverReadsALooseOrSymlinkedKeyFile(): void
    {
        $kernel = self::bootKernel();
        $key = base64_encode(random_bytes(32));
        $path = tempnam(sys_get_temp_dir(), 'basic-mail-key-');
        self::assertIsString($path);
        $link = $path . '-link';

        try {
            self::assertNotFalse(file_put_contents($path, $key));
            chmod($path, 0644);
            $tester = new CommandTester(new Application($kernel)->find('app:secrets:rotate'));
            self::assertSame(1, $tester->execute(['--previous-key-file' => $path], ['interactive' => false]));
            self::assertStringContainsString('readable only by its owner', $tester->getDisplay());
            self::assertStringNotContainsString($key, $tester->getDisplay());

            chmod($path, 0600);
            self::assertTrue(symlink($path, $link));
            $tester = new CommandTester(new Application($kernel)->find('app:secrets:rotate'));
            self::assertSame(1, $tester->execute(['--previous-key-file' => $link], ['interactive' => false]));
            self::assertStringContainsString('not a symlink', $tester->getDisplay());
            self::assertStringNotContainsString($key, $tester->getDisplay());
        } finally {
            @unlink($link);
            unlink($path);
        }
    }

    public function testRotationDoesNotTrustACurrentKeyLabelWithoutAuthenticatingTheCiphertext(): void
    {
        $client = $this->signedIn(Profile::Admin);
        self::assertSame(200, $this->send($client, 'PUT', $this->payload(0, 'synthetic-rotation-canary'))->getStatusCode());
        $vault = self::getContainer()->get(MailCredentialVault::class);
        $forged = 'v1:' . $vault->keyId() . ':broken:broken';
        self::getContainer()->get(Connection::class)->executeStatement('UPDATE mail_account SET smtp_password = ? WHERE id = ?', [$forged, 'active']);
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $path = tempnam(sys_get_temp_dir(), 'basic-mail-key-');
        self::assertIsString($path);

        try {
            self::assertNotFalse(file_put_contents($path, base64_encode(random_bytes(32))));
            chmod($path, 0600);
            $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('Test kernel missing.'))->find('app:secrets:rotate'));
            self::assertSame(1, $tester->execute(['--previous-key-file' => $path], ['interactive' => false]));
            self::assertStringNotContainsString($forged, $tester->getDisplay());
            self::assertSame($forged, self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']));
        } finally {
            unlink($path);
        }
    }

    public function testMutationRequiresASameOriginAndAnExplicitNullPasswordPreservesTheCredential(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $secret = 'canary-null-preserve-credential';
        $saved = $this->send($admin, 'PUT', $this->payload(0, $secret));
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $cipher = self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']);
        $body = json_encode($this->payload($saved->toArray()['version'], 'canary-must-not-be-stored'), \JSON_THROW_ON_ERROR);

        // The existing global guard answers before the use case: a missing or foreign Origin changes nothing.
        foreach ([[], ['Origin' => 'https://evil.invalid']] as $headers) {
            $refused = $admin->request('PUT', self::URL, ['headers' => $headers + ['Content-Type' => 'application/json'], 'body' => $body]);
            self::assertSame(403, $refused->getStatusCode());
        }
        self::assertSame($cipher, self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']));
        self::assertSame($saved->toArray()['version'], $admin->request('GET', self::URL)->toArray()['version']);

        $explicit = $this->payload($saved->toArray()['version']);
        $explicit['smtp']['password'] = null;
        $preserved = $this->send($admin, 'PUT', $explicit);
        self::assertSame(200, $preserved->getStatusCode(), $preserved->getContent(false));
        self::assertSame($cipher, self::getContainer()->get(Connection::class)->fetchOne('SELECT smtp_password FROM mail_account WHERE id = ?', ['active']), 'An explicit null, like a missing property, preserves the stored credential.');
    }

    public function testBlankLabelIsRejectedLikeTheRequiredFormField(): void
    {
        $payload = $this->payload(0);
        $payload['label'] = '   ';
        $response = $this->send($this->signedIn(Profile::Admin), 'PUT', $payload);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'label', 'code' => 'required']], $response->toArray(false)['violations']);
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_account'));
    }

    public function testImapStarttlsIsRefusedForNewSettingsAllowedForSmtpAndKeptWhileEditingStoredAccount(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $newImapStarttls = $this->payload(0);
        $newImapStarttls['imap']['encryption'] = 'starttls';
        $refused = $this->send($admin, 'PUT', $newImapStarttls);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame([['field' => 'imap.encryption', 'code' => 'unsupported']], $refused->toArray(false)['violations']);
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_account'));

        $smtpStarttls = $this->payload(0);
        $smtpStarttls['smtp']['encryption'] = 'starttls';
        $created = $this->send($admin, 'PUT', $smtpStarttls);
        self::assertSame(200, $created->getStatusCode(), $created->getContent(false));
        $saved = $created->toArray();
        self::assertSame('starttls', $saved['smtp']['encryption']);
        self::assertSame('tls', $saved['imap']['encryption']);

        $switchToStarttls = $this->payload($saved['version']);
        $switchToStarttls['smtp']['encryption'] = 'starttls';
        $switchToStarttls['imap']['encryption'] = 'starttls';
        $rejectedSwitch = $this->send($admin, 'PUT', $switchToStarttls);
        self::assertSame(422, $rejectedSwitch->getStatusCode());
        self::assertSame([['field' => 'imap.encryption', 'code' => 'unsupported']], $rejectedSwitch->toArray(false)['violations']);
        self::assertSame('tls', self::db()->fetchOne('SELECT imap_encryption FROM mail_account WHERE id = ?', ['active']));

        self::db()->update('mail_account', ['imap_encryption' => 'starttls', 'imap_verified' => true], ['id' => 'active'], ['imap_verified' => 'boolean']);

        $current = $admin->request('GET', self::URL)->toArray();
        self::assertSame('starttls', $current['imap']['encryption']);
        self::assertFalse($current['imap']['verified']);
        $keepStarttls = $this->payload($current['version']);
        $keepStarttls['label'] = 'Updated mailbox';
        $keepStarttls['smtp']['encryption'] = 'starttls';
        $keepStarttls['imap']['encryption'] = 'starttls';
        $kept = $this->send($admin, 'PUT', $keepStarttls);
        self::assertSame(200, $kept->getStatusCode(), $kept->getContent(false));
        self::assertSame('Updated mailbox', $kept->toArray()['label']);
        self::assertSame('starttls', $kept->toArray()['imap']['encryption']);

        $switchToTls = $this->payload($kept->toArray()['version']);
        $switchToTls['smtp']['encryption'] = 'starttls';
        $switchToTls['imap']['encryption'] = 'tls';
        $switched = $this->send($admin, 'PUT', $switchToTls);
        self::assertSame(200, $switched->getStatusCode(), $switched->getContent(false));
        self::assertSame('tls', $switched->toArray()['imap']['encryption']);

        $backToStarttls = $this->payload($switched->toArray()['version']);
        $backToStarttls['smtp']['encryption'] = 'starttls';
        $backToStarttls['imap']['encryption'] = 'starttls';
        $refusedAgain = $this->send($admin, 'PUT', $backToStarttls);
        self::assertSame(422, $refusedAgain->getStatusCode());
        self::assertSame([['field' => 'imap.encryption', 'code' => 'unsupported']], $refusedAgain->toArray(false)['violations']);
        self::assertSame('tls', self::db()->fetchOne('SELECT imap_encryption FROM mail_account WHERE id = ?', ['active']));
    }

    /** @param array{target:string,value:mixed} $change */
    #[DataProvider('invalidPayloads')]
    public function testInvalidAccountInputStoresNothing(array $change): void
    {
        $client = $this->signedIn(Profile::Admin);
        $payload = $this->payload(0);

        if ('smtp.host' === $change['target']) {
            $payload['smtp']['host'] = $change['value'];
        }

        if ('smtp.port' === $change['target']) {
            $payload['smtp']['port'] = $change['value'];
        }

        if ('smtp.username' === $change['target']) {
            $payload['smtp']['username'] = $change['value'];
        }

        if ('smtp.password' === $change['target']) {
            $payload['smtp']['password'] = $change['value'];
        }
        $response = $this->send($client, 'PUT', $payload);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => $change['target'], 'code' => 'invalid']], $response->toArray(false)['violations']);
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_account'));
    }

    /** @return iterable<string, array{array{target:string,value:mixed}}> */
    public static function invalidPayloads(): iterable
    {
        yield 'nonempty invalid host' => [['target' => 'smtp.host', 'value' => 'bad host']];

        yield 'invalid host' => [['target' => 'smtp.host', 'value' => "host.test\r\nBcc:x"]];

        yield 'invalid port' => [['target' => 'smtp.port', 'value' => 65536]];

        yield 'invalid username' => [['target' => 'smtp.username', 'value' => "user\r\nBcc:x"]];

        yield 'oversized password' => [['target' => 'smtp.password', 'value' => str_repeat('x', 4097)]];

        yield 'NUL password' => [['target' => 'smtp.password', 'value' => "x\0y"]];
    }

    /** @return list<string> */
    private function otherChannels(Client $admin, string $export): array
    {
        $channels = [];

        foreach ([Profile::Admin, Profile::Editorial, Profile::Contact, Profile::Customer, null] as $profile) {
            $other = match ($profile) {
                Profile::Admin => $admin,
                null           => $this->client(),
                default        => $this->signedIn($profile, $profile->name . '@example.org'),
            };
            $urls = ['/api/admin/outbox', '/api/admin/outbox?q=example', $export, '/api/site'];

            if (Profile::Admin !== $profile) {
                $urls[] = self::URL;
            }

            $other->disableReboot();
            $log = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $log);

            foreach ($urls as $url) {
                $answer = $other->request('GET', $url);

                if ('/api/site' === $url || (str_starts_with($url, '/api/admin/outbox') && $export !== $url && \in_array($profile, [Profile::Admin, Profile::Editorial, Profile::Contact], true))) {
                    self::assertSame(200, $answer->getStatusCode(), $url);
                }

                if ($export === $url) {
                    self::assertSame(Profile::Admin === $profile ? 200 : (null === $profile ? 401 : 403), $answer->getStatusCode());
                }

                if (self::URL === $url) {
                    self::assertSame(null === $profile ? 401 : 403, $answer->getStatusCode());
                }
                $channels[] = $answer->getContent(false) . json_encode($answer->getHeaders(false));
            }

            foreach ($log->getRecords() as $record) {
                $channels[] = $record->message . json_encode([$record->context, $record->extra]);
            }

            if (null === $profile || Profile::Admin === $profile) {
                continue;
            }
            self::assertSame(403, $this->send($other, 'PUT', $this->payload(0))->getStatusCode());
            self::assertSame(403, $other->request('GET', self::URL . '/test-recipients')->getStatusCode());

            foreach (['verify-smtp', 'verify-imap'] as $action) {
                self::assertSame(403, $other->request('POST', self::URL . '/' . $action, ['headers' => ['Origin' => self::ORIGIN], 'json' => ['version' => 1]])->getStatusCode());
            }
        }

        return $channels;
    }

    /** @return array<string,mixed> */
    private function payload(int $version, ?string $password = null): array
    {
        $smtp = ['host' => 'smtp4dev', 'port' => 2525, 'encryption' => 'none', 'username' => 'test-user'];

        if (null !== $password) {
            $smtp['password'] = $password;
        }

        return ['version' => $version, 'label' => 'Primary mailbox', 'fromName' => 'Basic', 'smtp' => $smtp, 'imap' => ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '']];
    }

    private function signedIn(Profile $profile, string $email = 'mail-admin@example.org'): Client
    {
        $client = $this->client();
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }
    private function client(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array<string,mixed> $body */
    private function send(Client $client, string $method, array $body): ResponseInterface
    {
        return $client->request($method, self::URL, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
