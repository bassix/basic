<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\ConfirmEmailChange;
use App\Core\Identity\Application\CustomerActions;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\RequestEmailChange;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\MailTransportFactory;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\FiberLockStore;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Mailer\Transport\TransportInterface;
use Symfony\Component\Uid\Uuid;

final class AccountErasureTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ADDRESS = 'occupied-erasure-canary@example.org';
    private const string NAME = 'Occupied erasure name canary';
    private const string NEW_ADDRESS = 'moved-erasure-canary@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private string $admin;
    private string $customer;
    private string $requester;
    private FiberLockStore $locks;

    #[\Override]
    protected function setUp(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $this->locks = new FiberLockStore();
        $container->set('app.limiter_lock_factory', new LockFactory($this->locks));
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $this->admin = self::staff('erasure-operator@example.org');
        $this->customer = self::staff(self::ADDRESS, 'trash', [Profile::Customer]);
        $this->requester = self::staff('erasure-requester@example.org', profiles: [Profile::Customer]);
        $users = $container->get(Users::class);
        $user = $users->byId($this->customer) ?? throw new \LogicException('Missing customer.');
        $user->rename(self::NAME);
        $users->save($user);
        $ledger = new AccountErasureRecorder();
        $ledger->ids = [$this->customer];
        $container->set(AccountErasureLedger::class, $ledger);
    }

    /** @return iterable<string, array{bool, bool}> */
    public static function interleavings(): iterable
    {
        foreach (['delete' => false, 'replay' => true] as $mode => $replay) {
            yield $mode . ' after lookup' => [$replay, true];

            yield $mode . ' before lookup' => [$replay, false];
        }
    }

    #[DataProvider('interleavings')]
    public function testOccupiedAddressNoticeAndErasureSerialize(bool $replay, bool $requestFirst): void
    {
        $container = self::getContainer();
        $request = $container->get(RequestEmailChange::class);
        $notice = new \Fiber(function () use ($request): void {
            $request($this->requester, self::ADDRESS, self::PASSWORD, 'erasure-client', 'account');
        });
        $erasure = new \Fiber(fn () => $this->erase($replay));

        if ($requestFirst) {
            // Admission follows the occupied-address lookup, while its address lock is still held.
            $this->locks->pauseAt = QueueBacklog::ADMISSION_LOCK;
            self::assertSame('paused', $notice->start());
            self::assertSame('waiting', $erasure->start());
            self::assertNotNull($container->get(Users::class)->byId($this->customer));
            $notice->resume();
            self::assertSame(1, $this->noticeCount());
            $erasure->resume();
        } else {
            // Deletion has the address lock before the competing request can look up its recipient.
            $this->locks->pauseAt = AcceptInvitation::lockKey($this->customer);
            self::assertSame('paused', $erasure->start());
            self::assertSame('waiting', $notice->start());
            $erasure->resume();
            $notice->resume();
            self::assertSame(0, $this->noticeCount());
            self::assertSame(1, (int) self::db()->fetchOne(
                'SELECT COUNT(*) FROM invitation WHERE user_id = ? AND new_email = ?',
                [$this->requester, self::ADDRESS],
            ));
        }
        self::assertTrue($notice->isTerminated());
        self::assertTrue($erasure->isTerminated());
        self::assertNull($container->get(Users::class)->byId($this->customer));
        self::assertSame(0, (int) self::db()->fetchOne(
            'SELECT COUNT(*) FROM reset_mail_record WHERE user_id = ?',
            [$this->customer],
        ));
        $rows = self::db()->fetchAllAssociative(
            'SELECT address, recipient_name, payload FROM mail_intent WHERE occasion = ?',
            ['account-exists'],
        );

        foreach ($rows as $row) {
            self::assertStringStartsWith('anonymized:', $row['address']);
            self::assertNull($row['recipient_name']);
            self::assertNull($row['payload']);
        }
    }

    /** @return iterable<string, array{bool}> */
    public static function erasures(): iterable
    {
        yield 'delete' => [false];

        yield 'replay' => [true];
    }

    #[DataProvider('erasures')]
    public function testNoticeAdmittedAfterAddressChangeAndDeletionIsErasedBeforeDelivery(bool $replay): void
    {
        $container = self::getContainer();
        $token = $this->prepareAddressChange();
        $notice = $this->pauseNoticeBeforeAdmission();
        $container->get(ConfirmEmailChange::class)('confirm-erasure-client', $token, 'account');
        self::assertSame(self::NEW_ADDRESS, $container->get(Users::class)->byId($this->customer)?->email()->value);
        $this->trashCustomer();
        $this->erase(false);
        // A new holder of A cannot make a notice for the deleted account deliverable.
        self::staff(self::ADDRESS, profiles: [Profile::Customer]);
        $notice->resume();
        self::assertTrue($notice->isTerminated());
        $row = $this->noticeRow();
        self::assertSame(self::ADDRESS, $row['address']);
        self::assertNotNull($row['payload']);
        self::assertSame($this->customer, self::db()->fetchOne(
            'SELECT user_id FROM reset_mail_record WHERE id = ?',
            [$row['record_id']],
        ));
        $log = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        $log->clear();

        if ($replay) {
            self::assertSame(0, $container->get(ReplayAccountErasures::class)('private-ledger'));
        }
        $server = $this->deliverNotice($row['id']);
        self::assertSame([], $server->accepted);
        $erased = $this->noticeRow();
        self::assertSame('cancelled', $erased['status']);
        self::assertStringStartsWith('anonymized:', $erased['address']);
        self::assertNull($erased['payload']);
        self::assertNull($erased['recipient_name']);
        self::assertNull(self::db()->fetchOne('SELECT budgeted_at FROM mail_intent WHERE id = ?', [$row['id']]));
        self::assertSame(0, (int) self::db()->fetchOne(
            'SELECT COUNT(*) FROM reset_mail_record WHERE user_id = ?',
            [$this->customer],
        ));
        $audits = array_values(array_filter(
            $log->getRecords(),
            static fn (\Monolog\LogRecord $record): bool => 'identity_mail_erased' === ($record->context['event'] ?? null)
                && $row['record_id'] === ($record->context['recordId'] ?? null),
        ));
        self::assertCount(1, $audits);
        self::assertSame(['event' => 'identity_mail_erased', 'recordId' => $row['record_id']], $audits[0]->context);
        $logged = json_encode($log->getRecords(), JSON_THROW_ON_ERROR);
        self::assertStringNotContainsString(self::ADDRESS, $logged);
        self::assertStringNotContainsString(self::NAME, $logged);
    }

    public function testNoticeStillSendsToCapturedAddressWhenItsAccountSurvives(): void
    {
        $token = $this->prepareAddressChange();
        $notice = $this->pauseNoticeBeforeAdmission();
        self::getContainer()->get(ConfirmEmailChange::class)('confirm-erasure-client', $token, 'account');
        $notice->resume();
        $row = $this->noticeRow();
        $server = $this->deliverNotice($row['id']);
        self::assertCount(1, $server->accepted);
        self::assertStringContainsString(self::ADDRESS, $server->accepted[0]->toString());
        self::assertSame('accepted', $this->noticeRow()['status']);
        self::assertSame($this->customer, self::db()->fetchOne(
            'SELECT user_id FROM reset_mail_record WHERE id = ?',
            [$row['record_id']],
        ));
    }

    public function testDeletionDuringTransportSelectionCannotDeliverCachedMail(): void
    {
        $notice = $this->pauseNoticeBeforeAdmission();
        $notice->resume();
        $server = new RecordingTransport();
        $erase = fn () => $this->erase(false);
        self::getContainer()->set(MailTransportFactory::class, new readonly class($server, $erase) implements MailTransportFactory {
            public function __construct(private TransportInterface $server, private \Closure $erase)
            {
            }

            public function transport(): TransportInterface
            {
                ($this->erase)();

                return $this->server;
            }
        });
        $row = $this->noticeRow();
        self::getContainer()->get(SendMailIntentHandler::class)(new SendMailIntent($row['id']));
        self::assertSame([], $server->accepted);
        self::assertSame('cancelled', $this->noticeRow()['status']);
        self::assertNull($this->noticeRow()['payload']);
    }

    #[DataProvider('erasures')]
    public function testErasureAnonymizesActiveSuppressionsAndDropsLiftedHistory(bool $replay): void
    {
        $container = self::getContainer();
        $suppressions = $container->get(MailSuppressions::class);
        $at = $container->get(Clock::class)->now();
        $active = Uuid::v7()->toRfc4122();
        $lifted = Uuid::v7()->toRfc4122();
        $unrelated = 'unrelated-suppression@example.org';

        foreach ([$active => self::ADDRESS, $lifted => self::ADDRESS, Uuid::v7()->toRfc4122() => $unrelated] as $id => $address) {
            $suppressions->add(new MailSuppression($id, $address, 'hard_bounce', '5.1.1', $at));
        }
        // The outbox holds a mail to the unrelated address, so its block goes on naming it.
        $container->get(MailIntents::class)->add(MailIntent::queue('contact-confirmation', Uuid::v7()->toRfc4122(), 'visitor', $unrelated, [], $at));
        self::assertTrue($suppressions->lift($lifted, $this->admin, $at));
        $this->erase($replay);
        $key = 'anonymized:' . $container->get(ClientKey::class)->emailKey('mail-suppression|' . self::ADDRESS);
        self::assertSame($key, self::db()->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$active]));
        self::assertFalse(self::db()->fetchOne('SELECT id FROM mail_suppression WHERE id = ?', [$lifted]));
        self::assertTrue($suppressions->isSuppressed(self::ADDRESS));
        self::assertTrue($suppressions->isSuppressed($unrelated));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression WHERE address = ?', [$unrelated]));
        self::assertTrue($suppressions->lift($active, $this->admin, $at));
        self::assertFalse($suppressions->isSuppressed(self::ADDRESS));
        self::assertSame('lifted:' . $active, self::db()->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$active]));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }

    private function erase(bool $replay): void
    {
        $container = self::getContainer();

        if ($replay) {
            self::assertSame(1, $container->get(ReplayAccountErasures::class)('private-ledger'));

            return;
        }
        $user = $container->get(Users::class)->byId($this->customer) ?? throw new \LogicException('Missing customer.');
        $container->get(CustomerActions::class)->run($this->admin, $this->customer, 'delete', ['version' => $user->version()]);
    }

    private function noticeCount(): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE occasion = ?', ['account-exists']);
    }

    private function prepareAddressChange(): string
    {
        $container = self::getContainer();
        self::db()->update('app_user', ['status' => 'active'], ['id' => $this->customer]);
        $user = $container->get(Users::class)->byId($this->customer) ?? throw new \LogicException('Missing customer.');
        $now = $container->get(Clock::class)->now();
        $token = $container->get(LinkTokens::class)->issue(LinkPurpose::EmailChange, $now);
        $container->get(Invitations::class)->add(Invitation::emailChange(
            Uuid::v7()->toRfc4122(),
            $user,
            EmailAddress::fromString(self::NEW_ADDRESS),
            $token->hash,
            $token->expiresAt,
            $now,
            'account',
        ));
        $container->get(EntityManagerInterface::class)->flush();

        return $token->raw;
    }

    /** @return \Fiber<void, mixed, mixed, void> */
    private function pauseNoticeBeforeAdmission(): \Fiber
    {
        $request = self::getContainer()->get(RequestEmailChange::class);
        $notice = new \Fiber(function () use ($request): void {
            $request($this->requester, self::ADDRESS, self::PASSWORD, 'erasure-client', 'account');
        });
        $this->locks->pauseBeforeAt = QueueBacklog::ADMISSION_LOCK;
        self::assertSame('paused', $notice->start());
        self::assertSame(0, $this->noticeCount());

        return $notice;
    }

    private function trashCustomer(): void
    {
        $container = self::getContainer();
        $user = $container->get(Users::class)->byId($this->customer) ?? throw new \LogicException('Missing customer.');
        $container->get(CustomerActions::class)->run($this->admin, $this->customer, 'trash', ['version' => $user->version()]);
    }

    /** @return array{id: string, record_id: string, address: string, status: string, payload: ?string, recipient_name: ?string} */
    private function noticeRow(): array
    {
        $row = self::db()->fetchAssociative(
            'SELECT id, record_id, address, status, payload, recipient_name FROM mail_intent WHERE occasion = ?',
            ['account-exists'],
        );
        self::assertIsArray($row);
        self::assertIsString($row['id']);
        self::assertIsString($row['record_id']);
        self::assertIsString($row['address']);
        self::assertIsString($row['status']);
        self::assertArrayHasKey('payload', $row);
        self::assertArrayHasKey('recipient_name', $row);

        if (null !== $row['payload']) {
            self::assertIsString($row['payload']);
        }

        if (null !== $row['recipient_name']) {
            self::assertIsString($row['recipient_name']);
        }

        return $row;
    }

    private function deliverNotice(string $id): RecordingTransport
    {
        $container = self::getContainer();
        $server = new RecordingTransport();
        $container->get(SwitchableTransportFactory::class)->use($server);
        $container->get(SendMailIntentHandler::class)(new SendMailIntent($id));

        return $server;
    }
}
