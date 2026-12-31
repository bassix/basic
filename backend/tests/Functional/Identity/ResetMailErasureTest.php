<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\RegisterAccount;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\RequestEmailChange;
use App\Core\Identity\Application\RequestPasswordReset;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class ResetMailErasureTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ADDRESS = 'reset-erasure-canary@example.org';
    private const string NAME = 'Reset erasure name canary';

    /** Cross the erasure adapter's page boundary. */
    private const int RESET_COUNT = 101;
    private const int REQUESTS_FOR_OPERATOR_NOTICE = 3;
    private const int FORGOT_WINDOW_SECONDS = 3600;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private Client $client;
    private string $admin;
    private string $customer;
    private AccountErasureRecorder $ledger;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();

        foreach (['password_reset_request', 'mail_intent', 'reset_mail_record'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
        $container = self::getContainer();
        $container->set(Clock::class, new MutableClock());
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $this->admin = self::staff('reset-erasure-operator@example.org');
        $this->customer = self::staff(self::ADDRESS, profiles: [Profile::Contact, Profile::Customer]);
        $user = $this->account();
        $user->rename(self::NAME);
        $container->get(Users::class)->save($user);
        $this->ledger = new AccountErasureRecorder();
        $container->set(AccountErasureLedger::class, $this->ledger);
    }

    #[DataProvider('entries')]
    public function testSentResetMailIsErasedAfterTrashAndAgainAfterRestoringTheTrashedBackup(string $entry, bool $deactivate): void
    {
        $container = self::getContainer();
        $container->get(RequestPasswordReset::class)('reset-erasure-client', self::ADDRESS, $entry);
        $em = $container->get(EntityManagerInterface::class);
        $intent = $em->getRepository(MailIntent::class)->findOneBy(['occasion' => RequestPasswordReset::MAIL]);
        self::assertInstanceOf(MailIntent::class, $intent);
        self::assertNull($intent->accountOwnerId);
        self::assertStringNotContainsString($this->customer, json_encode($intent->payload(), JSON_THROW_ON_ERROR));
        self::assertSame($entry, self::db()->fetchOne('SELECT entry FROM password_reset_request WHERE id = ?', [$intent->recordId]));
        self::assertSame('admin', self::db()->fetchOne('SELECT entry FROM reset_mail_record WHERE id = ?', [$intent->recordId]));
        self::assertNull($container->get(ResetMailRecords::class)->orphanedOwnerOf($intent->recordId));
        $server = new RecordingTransport();
        (MailWorker::handler($container, $server))(new SendMailIntent($intent->id));
        self::assertCount(1, $server->accepted);
        self::assertStringNotContainsString($this->customer, $server->accepted[0]->toString());
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, new SendMailIntent($intent->id))->status());
        self::signInAs($this->client, $this->customer);
        $export = $this->client->request('GET', '/api/account/export');
        self::assertSame(
            [['kind' => 'password-reset', 'sentAt' => $container->get(Clock::class)->now()->format(DATE_ATOM)]],
            $export->toArray()['messages']
        );
        self::assertStringNotContainsString($intent->recordId, $export->getContent());
        self::signInAs($this->client, $this->admin);
        $outbox = $this->client->request('GET', '/api/admin/outbox/' . $intent->id);
        self::assertSame(200, $outbox->getStatusCode());
        self::assertStringNotContainsString($this->customer, $outbox->getContent());

        if ($deactivate) {
            $this->act('deactivate');
        }
        $this->act('trash');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM password_reset_request'));
        $this->eraseAndReplay($intent, self::ADDRESS, self::NAME);
    }

    public function testCustomerOnlyResetIsDeliveredFromTheAdminOwnerTable(): void
    {
        $email = 'customer-only@example.org';
        $id = self::staff($email, profiles: [Profile::Customer]);
        $container = self::getContainer();
        $container->get(RequestPasswordReset::class)('customer-only-reset', $email, 'account');
        $intent = $this->intent(RequestPasswordReset::MAIL);
        self::assertSame('account', self::db()->fetchOne('SELECT entry FROM password_reset_request WHERE id = ?', [$intent->recordId]));
        self::assertSame([$id, 'admin'], self::db()->fetchNumeric('SELECT user_id, entry FROM reset_mail_record WHERE id = ?', [$intent->recordId]));
        self::assertNull($container->get(ResetMailRecords::class)->orphanedOwnerOf($intent->recordId));
        $server = new RecordingTransport();
        (MailWorker::handler($container, $server))(new SendMailIntent($intent->id));
        self::assertCount(1, $server->accepted);
    }

    public function testBothOrphanQueriesRequireTheCorrectOwnerTableAndIgnoreUnknownEntries(): void
    {
        $db = self::db();
        $now = '2031-03-01 10:00:00';
        $db->insert('customer', ['id' => 'buyer', 'kind' => 'person', 'source' => 'staff', 'status' => 'active', 'created_at' => $now, 'updated_at' => $now]);
        $db->insert('customer_person', [
            'id'             => 'person', 'customer_id' => 'buyer', 'email' => self::ADDRESS, 'locale' => 'en',
            'profile_source' => 'staff', 'created_at' => $now, 'updated_at' => $now,
        ]);
        $db->insert('customer_account', ['id' => 'login', 'person_id' => 'person', 'status' => 'invited', 'created_at' => $now]);
        $records = self::getContainer()->get(ResetMailRecords::class);

        foreach ([
            ['a', 'admin', 'gone', true],
            ['b', 'account', 'missing', true],
            ['c', 'admin', 'login', true],
            ['d', 'account', 'login', false],
            ['e', 'admin', $this->customer, false],
            ['f', 'unknown', 'gone', false],
            ['g', 'account', $this->customer, true],
            // A notice without an account belongs to the person, never to the customer (R-31-124).
            ['h', 'person', 'person', false],
            ['i', 'person', 'buyer', true],
        ] as [$id, $entry, $owner, $orphan]) {
            $db->insert('reset_mail_record', ['id' => $id, 'entry' => $entry, 'user_id' => $owner]);
            self::assertSame($orphan ? $owner : null, $records->orphanedOwnerOf($id));
        }
        self::assertSame(['a', 'b', 'c', 'g', 'i'], iterator_to_array($records->orphanedRecordIds(), false));
    }

    #[DataProvider('noticeStates')]
    public function testOperatorResetNoticeIsPrivatelyErasedInEveryStateAndOnReplay(string $entry, string $state): void
    {
        $container = self::getContainer();
        $container->get(OperatorSeeder::class)->seed();
        $request = $container->get(RequestPasswordReset::class);

        foreach (range(1, self::REQUESTS_FOR_OPERATOR_NOTICE) as $attempt) {
            $request('operator-notice-client-' . $attempt, self::ADDRESS, $entry);
        }
        $intent = $this->intent(RequestPasswordReset::NOTICE);
        self::assertNull($intent->accountOwnerId);
        $payload = $intent->payload();
        self::assertIsArray($payload);
        self::assertArrayHasKey('request', $payload);
        self::assertIsArray($payload['request']);
        self::assertArrayHasKey('fields', $payload['request']);
        self::assertSame(['account' => self::ADDRESS], $payload['request']['fields']);
        $clock = $container->get(Clock::class);
        self::assertInstanceOf(MutableClock::class, $clock);
        $clock->advance(self::FORGOT_WINDOW_SECONDS);
        $request('operator-notice-later', self::ADDRESS, $entry);
        self::assertSame(1, (int) self::db()->fetchOne(
            'SELECT COUNT(*) FROM mail_intent WHERE occasion = ?',
            [RequestPasswordReset::NOTICE],
        ));

        if ('archived' === $state) {
            $server = new RecordingTransport();
            (MailWorker::handler($container, $server))(new SendMailIntent($intent->id));
            self::assertCount(1, $server->accepted);
            $archive = $container->get(EntityManagerInterface::class)->find(MailArchive::class, $intent->id);
            self::assertInstanceOf(MailArchive::class, $archive);
            self::assertSame('skipped', $archive->status(), 'Identity content is excluded from Sent filing.');
        } elseif ('failed' === $state) {
            self::db()->update('mail_intent', ['status' => 'failed', 'failure_reason' => 'smtp'], ['id' => $intent->id]);
        }
        self::signInAs($this->client, $this->customer);
        $export = $this->client->request('GET', '/api/account/export');
        self::assertSame([], $export->toArray()['messages']);
        self::signInAs($this->client, $this->admin);
        $outbox = $this->client->request('GET', '/api/admin/outbox/' . $intent->id);
        self::assertSame(200, $outbox->getStatusCode());
        self::assertStringNotContainsString($this->customer, $outbox->getContent());
        $this->act('trash');
        $this->eraseAndReplay($intent, $intent->address, null);
        self::assertSame(
            'queued' === $state ? 'cancelled' : ('failed' === $state ? 'failed' : 'accepted'),
            self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intent->id])
        );
    }

    /** @return iterable<string, array{string, string}> */
    public static function noticeStates(): iterable
    {
        foreach (['admin', 'account'] as $entry) {
            foreach (['queued', 'failed', 'archived'] as $state) {
                yield $entry . ' ' . $state => [$entry, $state];
            }
        }
    }

    #[DataProvider('registrationNotices')]
    public function testNeutralRegistrationNoticesAreErasedWithoutTouchingOtherMail(string $state, string $occasion): void
    {
        $container = self::getContainer();
        $site = $container->get(SiteRepository::class);
        $settings = $site->settings() ?? throw new \LogicException('Missing settings.');
        $settings->changeRegistration('open');
        $site->saveSettings($settings);

        if ('staff' === $state) {
            $user = $this->account();
            $user->assign([Profile::Contact]);
            $container->get(Users::class)->save($user);
        } elseif ('active' !== $state) {
            $this->act($state);
        }
        $container->get(RegisterAccount::class)('neutral-registration-client', [
            'email'  => self::ADDRESS,
            'name'   => 'Untrusted registration name',
            'locale' => 'en',
        ]);
        $intent = $this->intent($occasion);
        self::assertNull($intent->accountOwnerId);
        $payload = $intent->payload();
        self::assertIsArray($payload);
        self::assertArrayHasKey('request', $payload);
        self::assertIsArray($payload['request']);
        self::assertArrayHasKey('fields', $payload['request']);
        self::assertIsArray($payload['request']['fields']);
        self::assertArrayNotHasKey('accountOwnerId', $payload['request']['fields']);
        $em = $container->get(EntityManagerInterface::class);
        $unrelated = [];

        foreach (['contact-operator', 'newsletter'] as $kind) {
            $mail = MailIntent::queue($kind, Uuid::v7()->toRfc4122(), 'visitor', self::ADDRESS, [], $container->get(Clock::class)->now());
            $em->persist($mail);
            $unrelated[] = $mail->id;
        }
        $em->flush();

        if ('active' === $state) {
            $user = $this->account();
            $user->changeEmail(EmailAddress::fromString('changed-erasure-canary@example.org'));
            $container->get(Users::class)->save($user);
        }

        if ('trash' !== $state) {
            $this->act('trash');
        }
        $this->eraseAndReplay($intent, self::ADDRESS, self::NAME);

        foreach ($unrelated as $id) {
            self::assertSame(self::ADDRESS, self::db()->fetchOne('SELECT address FROM mail_intent WHERE id = ?', [$id]));
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function registrationNotices(): iterable
    {
        yield 'existing customer' => ['active', 'account-exists'];

        yield 'existing staff' => ['staff', 'account-exists-staff'];

        yield 'deactivated customer' => ['deactivate', 'account-closed'];

        yield 'trashed customer' => ['trash', 'account-closed'];
    }

    public function testOccupiedAddressNoticeBelongsPrivatelyToTheRecipientAndNotTheRequester(): void
    {
        $container = self::getContainer();
        $container->get(RequestEmailChange::class)(
            $this->admin,
            self::ADDRESS,
            self::PASSWORD,
            'occupied-address-client',
            'admin',
        );
        $intent = $this->intent('account-exists');
        self::assertNull($intent->accountOwnerId);
        self::assertStringNotContainsString($this->admin, json_encode($intent->payload(), JSON_THROW_ON_ERROR));
        self::assertSame($this->customer, self::db()->fetchOne(
            'SELECT user_id FROM reset_mail_record WHERE id = ?',
            [$intent->recordId],
        ));
        $this->act('trash');
        $this->eraseAndReplay($intent, self::ADDRESS, self::NAME);
    }

    public function testUnknownResetCreatesNoCredentialMailOrPrivateAssociation(): void
    {
        self::getContainer()->get(RequestPasswordReset::class)('unknown-reset-client', 'unknown-reset@example.org', 'account');

        foreach (['password_reset_request', 'mail_intent', 'reset_mail_record'] as $table) {
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table));
        }
    }

    public function testQueuedResetsAcrossBatchesAreCancelledWithoutErasingAnotherAccountMail(): void
    {
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $requests = $container->get(PasswordResetRequests::class);
        $now = $container->get(Clock::class)->now();
        $user = $this->account();

        for ($count = 0; $count < self::RESET_COUNT; ++$count) {
            $id = Uuid::v7()->toRfc4122();
            $requests->add(PasswordResetRequest::issue($id, $user, hash('sha256', $id), $now->modify('+1 hour'), $now));
            $em->persist(MailIntent::queue(RequestPasswordReset::MAIL, $id, 'customer', self::ADDRESS, [], $now));
        }
        $em->flush();
        $container->get(RequestPasswordReset::class)('other-reset-client', 'reset-erasure-operator@example.org');
        $this->act('trash');
        $this->act('delete');
        $cancelled = self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE status = ? AND payload IS NULL', ['cancelled']);
        self::assertSame(self::RESET_COUNT, (int) $cancelled);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE address = ?', [self::ADDRESS]));
        self::assertSame([$this->admin], self::db()->fetchFirstColumn('SELECT user_id FROM reset_mail_record'));
        $retained = self::db()->fetchAssociative('SELECT address, status FROM mail_intent WHERE status = ?', ['queued']);
        self::assertSame(['address' => 'reset-erasure-operator@example.org', 'status' => 'queued'], $retained);
    }

    /** @return iterable<string, array{string, bool}> */
    public static function entries(): iterable
    {
        yield 'staff reset, then trash' => ['admin', false];

        yield 'customer reset, then trash' => ['account', false];

        yield 'staff reset, then deactivate and trash' => ['admin', true];

        yield 'customer reset, then deactivate and trash' => ['account', true];
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }

    private function eraseAndReplay(MailIntent $intent, string $address, ?string $name): void
    {
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $association = self::db()->fetchAssociative('SELECT * FROM reset_mail_record WHERE id = ?', [$intent->recordId]);
        self::assertSame(['id' => $intent->recordId, 'user_id' => $this->customer, 'entry' => 'admin'], $association);
        $account = self::db()->fetchAssociative('SELECT * FROM app_user WHERE id = ?', [$this->customer]);
        $mail = self::db()->fetchAssociative('SELECT * FROM mail_intent WHERE id = ?', [$intent->id]);
        self::assertIsArray($account);
        self::assertIsArray($mail);
        self::assertSame($address, $mail['address']);
        self::assertSame($name, $mail['recipient_name']);
        $this->act('delete');
        self::assertSame([$this->customer], $this->ledger->recorded);
        $this->assertErased($intent->id);

        // Restore the database state from after trash: there is no reset credential left to prove ownership.
        self::db()->insert('app_user', $account, ['registration_expired' => Types::BOOLEAN]);
        self::db()->insert('reset_mail_record', $association);
        unset($mail['id']);
        self::db()->update('mail_intent', $mail, ['id' => $intent->id]);
        $em->clear();
        $this->ledger->ids = $this->ledger->recorded;
        $replay = $container->get(ReplayAccountErasures::class);
        self::assertSame(1, $replay('private-ledger'));
        self::assertSame(0, $replay('private-ledger'));
        $this->assertErased($intent->id);
        self::assertNotNull($container->get(Users::class)->byId($this->admin));
    }

    private function assertErased(string $mailId): void
    {
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user WHERE id = ?', [$this->customer]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM reset_mail_record WHERE user_id = ?', [$this->customer]));
        $row = self::db()->fetchAssociative('SELECT address, recipient_name, subject, payload FROM mail_intent WHERE id = ?', [$mailId]);
        self::assertIsArray($row);
        self::assertStringStartsWith('anonymized:', $row['address']);
        self::assertSame([null, null, null], [$row['recipient_name'], $row['subject'], $row['payload']]);
    }

    private function act(string $action): void
    {
        if (!in_array(Profile::Customer, $this->account()->profiles(), true)) {
            $access = self::getContainer()->get(StaffAccess::class);

            match ($action) {
                'trash'  => $access->trash($this->admin, $this->customer),
                'delete' => $access->delete($this->admin, $this->customer),
                default  => throw new \LogicException('Unsupported staff fixture action.'),
            };

            return;
        }
        self::getContainer()->get(CustomerActions::class)->run($this->admin, $this->customer, $action, [
            'version' => $this->account()->version(),
        ]);
    }

    private function intent(string $occasion): MailIntent
    {
        $intent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy([
            'occasion' => $occasion,
        ]);
        self::assertInstanceOf(MailIntent::class, $intent);

        return $intent;
    }

    private function account(): User
    {
        return self::getContainer()->get(Users::class)->byId($this->customer) ?? throw new \LogicException('Missing fixture account.');
    }
}
