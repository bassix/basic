<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\BounceBatch;
use App\Core\Mail\Application\BounceMailbox;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailBounceCursors;
use App\Core\Mail\Application\MailDeliveryReports;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailProof;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\ProcessBounceReports;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Mail\Infrastructure\Messenger\FailedMailErrors;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AllTables;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use App\Tests\Unit\Mail\DsnParserTest;
use Doctrine\DBAL\ParameterType;
use Monolog\Formatter\JsonFormatter;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Mailer\Exception\UnexpectedResponseException;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mailer\Transport\AbstractTransport;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\Stamp\ErrorDetailsStamp;
use Symfony\Component\Messenger\Stamp\SentToFailureTransportStamp;
use Symfony\Component\Messenger\Transport\Serialization\SerializerInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * No queue, log or block list names an account of today that was erased (#2827). Every path is the real one: sign-in and
 * change over HTTP, the worker of the queue, the deletion in the administration and the replay after a restore.
 */
#[Group('critical')]
final class MailTracesTest extends ApiTestCase
{
    use AllTables;
    use SampleRows;
    use StaffAccounts;

    private const string ADDRESS = 'zelda.quist@example.org';

    private const string NEXT = 'zelda.new@example.org';

    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private string $admin;

    private string $password = self::PASSWORD;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $container->get(ModuleStates::class)->save('customers', true);
        MailWorker::settings($container);
        $this->admin = self::staff('operator@example.org');
    }

    /** @return iterable<string, array{Profile}> */
    public static function accounts(): iterable
    {
        yield 'customer' => [Profile::Customer];

        yield 'staff' => [Profile::Contact];
    }

    #[DataProvider('accounts')]
    public function testTheRefusalOfAMailServerNamesNobodyInTheQueueAndTheLog(Profile $profile): void
    {
        $id = $this->account($profile);
        $this->refusedThreeTimes();

        // Before any erasure: the state, the code and the words of the server are there, the address is not.
        $body = $this->failed()['body'];
        self::assertStringContainsString('5.1.1 <[address]>: Recipient address rejected: user [address] unknown in local table', $body);
        self::assertSame(['failed', 'smtp_550', 3], array_values((array) self::db()->fetchAssociative('SELECT status, failure_reason, attempts FROM mail_intent WHERE address = ?', [self::ADDRESS])));
        $log = $this->log();
        self::assertStringContainsString('Recipient address rejected', $log);
        self::assertDoesNotMatchRegularExpression('~zelda|quist~i', $body . $log);

        $this->erase($profile, $id);
        self::assertSame([], $this->found());
        self::assertSame($body, $this->failed()['body'], 'The entry stays for the operator.');
    }

    /** The server names where the mail was forwarded to: people who have nothing to do with this site. */
    public function testTheAnswerNamesNobodyElseInTheQueueAndTheLogEither(): void
    {
        $this->account(Profile::Customer);
        $this->refusedThreeTimes(', forwarded to <"Yolanda Brix"@example.net>, "Yolanda Brix" <y@example.net>, rfc822;yolanda+2Ebrix+40example.net, <yolanda@mailhost>, yolanda.brix@' . "\r\n550 5.1.1 example.net and yolanda.\r\n550 5.1.1 brix@example.net, yolanda/@example.org, brix?@example.org");
        $everything = $this->failed()['body'] . $this->log();
        self::assertStringContainsString('forwarded to <[address]>, <[address]>, rfc822;[address], <[address]>, [address] and [address], [address], [address]', stripslashes($everything));
        self::assertDoesNotMatchRegularExpression('~yolanda|brix~i', $everything);
    }

    /** @return iterable<string, array{string}> */
    public static function cleaners(): iterable
    {
        yield 'the daily task' => ['daily'];

        yield 'the daily task after the erasure' => ['later'];

        yield 'the replay after a restore' => ['replay'];
    }

    #[DataProvider('cleaners')]
    public function testAnEntryFromBeforeTheUpdateLosesTheAddressAndKeepsTheRest(string $cleaner): void
    {
        $id = $this->account(Profile::Customer);
        $this->refusedThreeTimes();
        $entry = $this->asBeforeTheUpdate();
        self::assertStringContainsString('user zelda.quist unknown', $entry['body']);

        if ('replay' === $cleaner) {
            self::assertSame(1, $this->replay($id));
        } else {
            if ('later' === $cleaner) {
                $this->erase(Profile::Customer, $id);
            }
            self::getContainer()->get(FailedMailErrors::class)();
        }

        if ('daily' !== $cleaner) {
            self::assertSame([], $this->found());
        }
        $after = $this->failed();
        self::assertDoesNotMatchRegularExpression('~zelda|quist|yolanda|brix~i', $after['body']);
        self::assertSame(['body' => null] + $entry, ['body' => null] + $after, 'The same entry in the same queue.');
        self::assertStringContainsString('later' === $cleaner ? 'UnexpectedResponseException' : 'user [address] unknown in local table', $after['body']);
        $envelope = self::getContainer()->get(SerializerInterface::class)->decode(['body' => $after['body']]);
        self::assertSame([550], array_map(static fn (ErrorDetailsStamp $stamp): int|string => $stamp->getExceptionCode(), $envelope->all(ErrorDetailsStamp::class)));
        self::getContainer()->get(FailedMailErrors::class)();
        self::assertSame($after, $this->failed(), 'A second run changes nothing.');

        $show = $this->command('messenger:failed:show');
        self::assertSame(0, $show->execute(['id' => $after['id'], '-vv' => true]));
        self::assertStringContainsString('550', $show->getDisplay());

        if ('daily' === $cleaner) {
            // The operator can still try again, and this time the server takes it.
            $server = new RecordingTransport();
            self::getContainer()->get(SwitchableTransportFactory::class)->use($server);
            self::assertSame(0, $this->command('messenger:failed:retry')->execute(['id' => [$after['id']], '--force' => true]));
            self::assertSame(0, $this->command('messenger:consume')->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
            self::assertCount(1, $server->accepted);
        }
    }

    #[DataProvider('accounts')]
    public function testABlockOfAFormerAddressGoesOnWithoutNamingIt(Profile $profile): void
    {
        $id = $this->account($profile);
        $block = $this->block(self::ADDRESS);
        $this->change(self::NEXT);

        self::assertStringStartsWith('anonymized:', (string) self::db()->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$block]));
        self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::ADDRESS), 'The block goes on working.');
        self::assertFalse(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::NEXT));

        $this->block(self::NEXT);
        $this->erase($profile, $id);
        self::assertSame([], $this->found());
        self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::NEXT));
    }

    /** @return iterable<string, array{'change'|'delete'|'replay', bool}> what takes the address from the account, and whether a subscriber has it too */
    public static function endings(): iterable
    {
        foreach (['the confirmed change' => 'change', 'the deletion' => 'delete', 'the replay after a restore' => 'replay'] as $name => $end) {
            yield $name . ', and a subscriber has the address' => [$end, true];

            yield $name . ', and nobody else has the address' => [$end, false];
        }
    }

    /**
     * #2848: a block names the address, and keeps the history of a lifted one, as long as somebody else has it.
     *
     * @param 'change'|'delete'|'replay' $end
     */
    #[DataProvider('endings')]
    public function testABlockKeepsTheNameWhileSomebodyElseHasTheAddress(string $end, bool $held): void
    {
        $id = $this->account(Profile::Contact);

        if ($held) {
            self::sample(self::db(), 'newsletter_subscriber', ['email' => self::ADDRESS, 'status' => 'confirmed']);
        }
        $block = $this->block(self::ADDRESS);
        $lifted = $this->block(self::ADDRESS);
        self::db()->update('mail_suppression', ['lifted_at' => '2031-03-02 10:00:00', 'lifted_by' => 'an administrator'], ['id' => $lifted]);

        match ($end) {
            'change' => $this->change(self::NEXT),
            'delete' => $this->erase(Profile::Contact, $id),
            'replay' => self::assertSame(1, $this->replay($id)),
        };
        $blocks = self::db()->fetchAllKeyValue('SELECT id, address FROM mail_suppression');
        $held ? self::assertSame(self::ADDRESS, $blocks[$block]) : self::assertStringStartsWith('anonymized:', (string) $blocks[$block]);
        self::assertSame($held ? self::ADDRESS : null, $blocks[$lifted] ?? null);
        self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::ADDRESS));
    }

    /** @return iterable<string, array{list<string>}> the mails to the former address, in the order in which their reports arrive */
    public static function reports(): iterable
    {
        yield 'the notice about the change comes last' => [['password-changed', 'account-email-changed']];

        yield 'the notice about the change comes first' => [['account-email-changed', 'password-changed']];

        yield 'only mails from before the change' => [['password-changed', 'password-changed']];
    }

    /**
     * An address that does not work may be the reason for the change. The reports about the mails to it arrive afterwards.
     *
     * @param list<string> $occasions
     */
    #[DataProvider('reports')]
    public function testABlockThatFollowsTheChangeDoesNotNameTheFormerAddressEither(array $occasions): void
    {
        $this->account(Profile::Customer);

        foreach (['another horse battery staple', 'a third horse battery staple'] as $new) {
            self::assertSame(204, $this->post('/api/me/change-password', ['currentPassword' => $this->password, 'newPassword' => $new])->getStatusCode());
            $this->password = $new;
        }
        $this->change(self::NEXT);
        $sent = [];

        foreach (self::db()->fetchAllAssociative('SELECT id, occasion FROM mail_intent WHERE address = ? ORDER BY id', [self::ADDRESS]) as $mail) {
            self::assertSame('5', ((string) $mail['id'])[14], 'An id the system made itself.');
            $server = new RecordingTransport();
            MailWorker::handler(self::getContainer(), $server)(new SendMailIntent((string) $mail['id']));
            $proof = 1 === preg_match('/^X-Basic-Proof: (\S+)\r$/m', $server->accepted[0]->toString(), $match) ? $match[1] : self::fail('Every mail carries the mark.');
            $sent[(string) $mail['occasion']][] = [(string) $mail['id'], $proof];
        }

        foreach ($occasions as $number => $occasion) {
            // The next mail of this kind: the second password notice if there are two.
            $this->bounce($sent[$occasion][\count(array_keys(\array_slice($occasions, 0, $number), $occasion, true))] ?? self::fail('No such mail.'), $number);
        }
        self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed(self::ADDRESS));
        self::assertDoesNotMatchRegularExpression('~zelda~', implode(' ', self::db()->fetchFirstColumn('SELECT address FROM mail_suppression')));
    }

    /** @return iterable<string, array{'delete'|'module'|'replay'}> */
    public static function erasures(): iterable
    {
        yield 'the deletion' => ['delete'];

        // Without the trash before it: the link to the address she asked for is still open.
        yield 'the deletion of the module data' => ['module'];

        yield 'the replay after a restore' => ['replay'];
    }

    /**
     * Blocks from before the update, and one of an address that she asked for and never confirmed: only the mails still know them.
     *
     * @param 'delete'|'module'|'replay' $way
     */
    #[DataProvider('erasures')]
    public function testTheErasureFindsBlocksThroughTheMailsOfTheAccount(string $way): void
    {
        $id = $this->account(Profile::Customer);
        $this->change(self::NEXT);
        self::assertSame(202, $this->post('/api/me/email', ['newEmail' => 'zelda.wish@example.org', 'password' => self::PASSWORD])->getStatusCode());
        $other = $this->block('somebody.else@example.org');
        $operator = $this->block('system@example.org');

        foreach (['somebody.else@example.org', 'system@example.org'] as $address) {
            // The outbox knows them, so these two blocks go on naming them.
            self::getContainer()->get(MailIntents::class)->add(MailIntent::queue('contact-confirmation', Uuid::v7()->toRfc4122(), 'visitor', $address, [], self::getContainer()->get(Clock::class)->now()));
        }

        foreach ([self::ADDRESS, self::NEXT, 'zelda.wish@example.org'] as $address) {
            $this->block($address);
        }
        match ($way) {
            'delete' => $this->erase(Profile::Customer, $id),
            'module' => self::getContainer()->get(StaffAccess::class)->eraseCustomerData($id),
            'replay' => self::assertSame(1, $this->replay($id)),
        };

        self::assertSame([], $this->found());
        self::assertSame(['somebody.else@example.org', 'system@example.org'], self::db()->fetchFirstColumn('SELECT address FROM mail_suppression WHERE id IN (?, ?) ORDER BY address', [$other, $operator]));

        foreach ([self::ADDRESS, self::NEXT, 'zelda.wish@example.org'] as $address) {
            self::assertTrue(self::getContainer()->get(MailSuppressions::class)->isSuppressed($address));
        }
    }

    /** A failure among the leftovers stops nobody: the account and its mails go all the same, and the replay says that something is left. */
    public function testAFailureAmongTheLeftoversStopsNobody(): void
    {
        $serializer = self::createStub(SerializerInterface::class);
        $serializer->method('decode')->willThrowException(new \Error('canary'));
        self::getContainer()->set('messenger.transport.native_php_serializer', $serializer);
        $id = $this->account(Profile::Customer);
        $request = new NotificationRequest('account-closed', MailWorker::RECORD_ID, 'customer', self::ADDRESS, 'en', new BrandingSnapshot('Example', 'en', ['en']), ['accountOwnerId' => $id]);
        self::getContainer()->get(MailIntents::class)->add(MailIntent::queue($request->occasion, $request->recordId, $request->role, $request->address, ['request' => $request->toArray()], self::getContainer()->get(Clock::class)->now()));
        self::db()->insert('messenger_messages', ['body' => '{}', 'headers' => '[]', 'queue_name' => 'failed', 'created_at' => '2031-03-01 10:00:00', 'available_at' => '2031-03-01 10:00:00']);

        try {
            $this->replay($id);
            self::fail('Something is left.');
        } catch (\RuntimeException $left) {
            self::assertStringContainsString('are left', $left->getMessage());
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user WHERE id = ?', [$id]));
        self::assertSame([], $this->found());
    }

    private function account(Profile $profile): string
    {
        $id = self::staff(self::ADDRESS, profiles: [$profile]);
        self::signInAs($this->client, $id);

        return $id;
    }

    private function change(string $address): void
    {
        self::assertSame(202, $this->post('/api/me/email', ['newEmail' => $address, 'password' => $this->password])->getStatusCode());
        $payload = json_decode((string) self::db()->fetchOne("SELECT payload FROM mail_intent WHERE occasion = 'account-email-change' AND address = ?", [$address]), true);
        $url = self::getContainer()->get(FieldSealer::class)->open($payload['request']['fields']['link']);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        $entry = str_contains($url, '/admin/email') ? 'admin' : 'account';
        $form = self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE);
        self::assertSame(204, $this->post('/api/account/email/' . $entry . '/confirm', ['token' => $query['token']] + get_object_vars($form))->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user WHERE email = ?', [$address]));
        $user = (string) self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', [$address]);
        self::signInAs($this->client, $user);
    }

    private function block(string $address): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(MailSuppressions::class)->add(new MailSuppression($id, $address, 'hard_bounce', '5.1.1', new \DateTimeImmutable('2031-03-01 10:00:00')));

        return $id;
    }

    /** @param array{string, string} $mail the id and the mark of a mail that went out */
    private function bounce(array $mail, int $number): void
    {
        $c = self::getContainer();
        $account = MailAccount::create('Bounces', 'Sender', ['host' => 'smtp.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => 'u', 'password' => null], ['host' => 'imap.example.invalid', 'port' => 993, 'encryption' => 'tls', 'username' => 'u@example.invalid', 'password' => null], $c->get(Clock::class)->now(), 'test');
        $account->markVerified('imap');
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $mailbox = self::createStub(BounceMailbox::class);
        $mailbox->method('read')->willReturn(new BounceBatch(7, [$number + 1 => DsnParserTest::dsn('failed', '5.1.1', recipient: self::ADDRESS, intent: $mail[0], reportId: 'report-' . $number, proof: $mail[1])], $number + 1, false, false));
        $process = new ProcessBounceReports($accounts, $mailbox, $c->get(MailIntents::class), $c->get(MailDeliveryReports::class), $c->get(MailSuppressions::class), new DsnParser(), $c->get(MailBounceCursors::class), $c->get(BulkMailHolds::class), $c->get(Clock::class), new NullLogger(), $c->get(ForgetMailRecords::class), $c->get(MailProof::class));
        self::assertSame(['matched' => 1, 'unmatched' => 0, 'blocked' => $number, 'safetyStop' => false], $process->run());
    }

    /** A change of the password asks for a mail to her, and the server refuses it three times: twice directly, then in the real worker. */
    private function refusedThreeTimes(string $more = ''): void
    {
        $new = 'another horse battery staple';
        self::assertSame(204, $this->post('/api/me/change-password', ['currentPassword' => $this->password, 'newPassword' => $new])->getStatusCode());
        $this->password = $new;
        $message = new SendMailIntent((string) self::db()->fetchOne('SELECT id FROM mail_intent WHERE address = ?', [self::ADDRESS]));
        $server = new class($more) extends AbstractTransport {
            public function __construct(private readonly string $more)
            {
                parent::__construct();
            }

            public function __toString(): string
            {
                return 'refusing://';
            }

            protected function doSend(SentMessage $message): void
            {
                throw new UnexpectedResponseException('Expected response code "250" but got code "550", with message "550 5.1.1 <Zelda.Quist@example.org>: Recipient address rejected: user zelda.quist unknown in local table' . $this->more . '".', 550);
            }
        };
        self::getContainer()->get(SwitchableTransportFactory::class)->use($server);
        $direct = MailWorker::handler(self::getContainer(), $server);

        foreach ([1, 2] as $attempt) {
            try {
                $direct($message);
                self::fail('The server refuses.');
            } catch (RecoverableMessageHandlingException $refusal) {
                self::assertStringStartsWith('Mail intent rejected, attempt ' . $attempt, $refusal->getMessage());
            }
        }
        // Without the reset between two messages, which would empty the log that the test reads.
        self::assertSame(0, $this->command('messenger:consume')->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20', '--no-reset' => null]));
    }

    /**
     * The same entry as v3.9 wrote it: the exception of the mail server was the previous one.
     *
     * @return array<string, mixed>
     */
    private function asBeforeTheUpdate(): array
    {
        $entry = $this->failed();
        $serializer = self::getContainer()->get(SerializerInterface::class);
        $message = $serializer->decode(['body' => $entry['body']])->getMessage();
        $refusal = new UnexpectedResponseException('Expected response code "250" but got code "550", with message "550 5.1.1 <Zelda.Quist@example.org>: Recipient address rejected: user zelda.quist unknown in local table, forwarded to yolanda/@example.org, brix?@example.org".', 550);
        $envelope = new Envelope($message, [new SentToFailureTransportStamp('async'), ErrorDetailsStamp::create(new UnrecoverableMessageHandlingException('Mail intent failed after 3 rejected attempts.', 550, $refusal))]);
        self::db()->update('messenger_messages', ['body' => $serializer->encode($envelope)['body']], ['id' => $entry['id']], ['body' => ParameterType::STRING]);

        return $this->failed();
    }

    /** @return array<string, mixed> */
    private function failed(): array
    {
        $rows = self::db()->fetchAllAssociative("SELECT * FROM messenger_messages WHERE queue_name = 'failed'");
        self::assertCount(1, $rows);

        return array_map(static fn (mixed $value): mixed => \is_resource($value) ? stream_get_contents($value) : $value, $rows[0]);
    }

    private function log(): string
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);

        return implode("\n", array_map(new JsonFormatter()->format(...), $handler->getRecords()));
    }

    private function erase(Profile $profile, string $id): void
    {
        $customer = Profile::Customer === $profile;

        if ($customer) {
            self::assertSame(204, $this->post('/api/account/close', ['password' => $this->password])->getStatusCode());
        }
        $this->client->getKernelBrowser()->restart();
        self::signInAs($this->client, $this->admin);
        $url = ($customer ? '/api/admin/customers/' : '/api/admin/users/') . $id;

        if (!$customer) {
            self::assertSame(200, $this->post($url . '/trash', new \stdClass())->getStatusCode());
        }
        $body = $customer ? ['version' => $this->client->request('GET', $url)->toArray()['version']] : new \stdClass();
        $response = $this->client->request('DELETE', $url, ['headers' => ['Origin' => self::ORIGIN], 'json' => $body]);
        self::assertSame(204, $response->getStatusCode(), $response->getContent(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user WHERE id = ?', [$id]));
    }

    private function replay(string $id): int
    {
        $ledger = (string) tempnam(sys_get_temp_dir(), 'traces-');

        try {
            file_put_contents($ledger, json_encode(['id' => $id, 'at' => '2031-03-02T10:00:00+00:00']) . "\n");

            return self::getContainer()->get(ReplayAccountErasures::class)($ledger);
        } finally {
            unlink($ledger);
        }
    }

    /** @param array<string, mixed>|\stdClass $body */
    private function post(string $path, array|\stdClass $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => self::ORIGIN], 'json' => $body]);
    }

    private function command(string $name): CommandTester
    {
        self::assertInstanceOf(KernelInterface::class, self::$kernel);
        $application = new Application(self::$kernel);
        $application->setAutoExit(false);

        return new CommandTester($application->find($name));
    }

    /** @return array<string, string> every place in the database that names her */
    private function found(): array
    {
        $found = [];

        foreach (self::allTables(self::db()) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                foreach ($row as $column => $value) {
                    $text = \is_resource($value) ? (string) stream_get_contents($value) : (string) $value;

                    if (1 === preg_match('~zelda|quist~i', $text)) {
                        $found[$table . '.' . $column] = $text;
                    }
                }
            }
        }

        return $found;
    }
}
