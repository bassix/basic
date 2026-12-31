<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Domain\ContactAttachment;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Domain\Profile;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class ModuleDataTest extends ApiTestCase
{
    use StaffAccounts;

    private const array ORIGIN = ['Origin' => 'http://localhost'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[TestWith(['contact', 'Kontakt', 'enquiries'])]
    #[TestWith(['newsletter', 'Newsletter', 'subscribers'])]
    #[TestWith(['customers', 'Customers', 'customers'])]
    #[TestWith(['comments', 'Comments', 'comments'])]
    #[TestWith(['statistics', 'Statistics', 'counters'])]
    public function testDeleteOnlyConfirmedData(string $module, string $name, string $kind): void
    {
        $path = '/api/admin/modules/' . $module . '/data';
        $client = $this->admin('comments' === $module);
        $container = self::getContainer();
        $id = $this->seed($module);

        if ('contact' === $module) {
            $journal = $this->createMock(ContactDeletionLedger::class);
            $journal->expects(self::once())->method('beginDeletion')->with($id, self::isInstanceOf(\DateTimeImmutable::class))->willReturn('operation');
            $journal->expects(self::once())->method('markCommitted')->with('operation');
            $container->set(ContactDeletionLedger::class, $journal);
        } elseif ('newsletter' === $module) {
            $journal = $this->createMock(NewsletterErasureLedger::class);
            $journal->expects(self::once())->method('record')->with($id, self::isInstanceOf(\DateTimeImmutable::class));
            $container->set(NewsletterErasureLedger::class, $journal);
        } elseif ('customers' === $module) {
            $journal = $this->createMock(AccountErasureLedger::class);
            $journal->expects(self::once())->method('record')->with($id, self::isInstanceOf(\DateTimeImmutable::class));
            $container->set(AccountErasureLedger::class, $journal);
        }
        $preview = $client->request('GET', $path);
        self::assertStringContainsString('no-store', $preview->getHeaders()['cache-control'][0]);
        $data = $preview->toArray();
        self::assertSame(1, $data['counts'][$kind]);

        if ('contact' === $module) {
            self::assertTrue($data['active']);
            self::assertSame(1, $data['counts']['attachments']);
        }
        $body = ['name' => $name, 'active' => $data['active'], 'total' => $data['total']];
        $post = static fn (array $input): int => $client->request('POST', $path, ['json' => $input, 'headers' => self::ORIGIN])->getStatusCode();
        self::assertSame(422, $post(['name' => $name . ' '] + $body));
        $this->assertRefusal($module, 'invalid_request');
        self::assertSame(409, $post(['active' => !$data['active']] + $body));
        $this->assertRefusal($module, 'state_conflict');

        if ('statistics' !== $module) {
            self::assertSame(422, $post($body));
            self::assertSame(422, $post(['password' => 'obsolete'] + $body));
            $body['password'] = self::PASSWORD;
        }
        self::assertSame($data, $client->request('GET', $path)->toArray());
        self::assertSame(200, $post($body));
        $after = $client->request('GET', $path)->toArray();
        self::assertSame(0, $after['total']);
        self::assertSame($data['active'], $after['active']);

        if ('customers' === $module) {
            self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
        }
    }

    #[TestWith(['contact', 'enquiries', true])]
    #[TestWith(['contact', 'enquiries'])]
    #[TestWith(['customers', 'customers'])]
    #[TestWith(['newsletter', 'subscribers'])]
    public function testErasureLocksCoverCommitAndQueuedRetry(string $module, string $kind, bool $sync = false): void
    {
        $this->admin();
        $id = $this->seed($module);
        $container = self::getContainer();
        $store = new class(self::db()) extends InMemoryStore {
            /** @var list<string> */
            public array $acquired = [];

            public function __construct(private readonly Connection $db)
            {
            }

            public function delete(Key $key): void
            {
                ModuleDataTest::assertFalse($this->db->isTransactionActive());
                parent::delete($key);
            }

            public function save(Key $key): void
            {
                ModuleDataTest::assertFalse($this->db->isTransactionActive());
                $this->acquired[] = (string) $key;
                parent::save($key);
            }
        };
        $container->set('app.limiter_lock_factory', new LockFactory($store));
        $ledger = match ($module) {
            'contact'   => ContactDeletionLedger::class,
            'customers' => AccountErasureLedger::class,
            default     => NewsletterErasureLedger::class,
        };
        $journal = $this->createMock($ledger);

        if ($journal instanceof ContactDeletionLedger) {
            $journal->expects(self::once())->method('beginDeletion')->with($id, self::anything())->willReturn('operation');
            $journal->expects(self::once())->method('markCommitted')->willReturnCallback(static function (): void {
                self::assertFalse(self::db()->isTransactionActive());
            });
        } else {
            $journal->expects(self::once())->method('record')->with($id, self::anything());
        }
        $container->set($ledger, $journal);
        $worker = $container->get(ModuleDataDeletion::class);
        self::assertInstanceOf(ModuleDataDeletion::class, $worker);
        $batch = new EraseModuleBatch($module, 'operator', [[$kind, $id]]);

        if ($sync) {
            self::assertFalse($worker->request($module, 'operator', 2));
        } else {
            $worker($batch);
        }
        self::assertSame(0, array_sum($worker->counts($module)));
        $worker($batch);

        if ('customers' === $module) {
            self::assertSame('users-admin-invariant', $store->acquired[0]);
            self::assertStringStartsWith('register-', $store->acquired[1]);
            self::assertSame(AcceptInvitation::lockKey($id), $store->acquired[2]);
        } else {
            self::assertSame('mail-admission', $store->acquired[0]);
        }

        if ('newsletter' === $module) {
            self::assertSame('newsletter-subscriber-' . $id, $store->acquired[1]);
        }
    }

    public function testRememberedSessionCannotEraseStatistics(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost']);
        $client->disableReboot();
        self::staff('remember@example.org');
        $this->seed('statistics');
        $credentials = self::credentials('remember@example.org', override: ['remember' => true]);
        self::assertSame(200, $client->request('POST', '/api/login', ['json' => $credentials, 'headers' => self::ORIGIN])->getStatusCode());
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');
        $path = '/api/admin/modules/statistics/data';
        $preview = $client->request('GET', $path)->toArray();
        $body = ['name' => 'Statistics', 'total' => 1, 'active' => $preview['active']];
        $response = $client->request('POST', $path, ['json' => $body, 'headers' => self::ORIGIN]);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('password_confirmation_required', $response->toArray(false)['code']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM insights_daily'));
    }

    public function testMixedCustomerKeepsStaffAccessAndIsNeverErasedAsAnAccount(): void
    {
        $client = $this->admin();
        $id = self::staff('mixed@example.org', profiles: [Profile::Contact, Profile::Customer]);
        $journal = $this->createMock(AccountErasureLedger::class);
        $journal->expects(self::never())->method('record');
        self::getContainer()->set(AccountErasureLedger::class, $journal);
        $path = '/api/admin/modules/customers/data';
        $body = ['name' => 'Customers', 'total' => 1, 'active' => false, 'password' => self::PASSWORD];
        self::assertSame(200, $client->request('POST', $path, ['json' => $body, 'headers' => self::ORIGIN])->getStatusCode());
        $profiles = self::db()->fetchOne('SELECT profiles FROM app_user WHERE id = ?', [$id]);
        self::assertIsString($profiles);
        self::assertSame([Profile::Contact->value], json_decode($profiles, true, 3, \JSON_THROW_ON_ERROR));
    }

    public function testDeletionAttemptsAreLimitedEvenWithoutAPassword(): void
    {
        $client = $this->admin();
        $this->seed('statistics');
        $path = '/api/admin/modules/statistics/data';

        for ($i = 0; $i < 10; ++$i) {
            self::assertSame(422, $client->request('POST', $path, ['json' => ['name' => 'wrong'], 'headers' => self::ORIGIN])->getStatusCode());
        }
        $reply = $client->request('POST', $path, ['json' => ['name' => 'Statistics'], 'headers' => self::ORIGIN]);
        self::assertSame(429, $reply->getStatusCode());
        self::assertArrayHasKey('retry-after', $reply->getHeaders(false));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM insights_daily'));
    }

    public function testOriginAndModulePermissionProtectTheSameSelection(): void
    {
        $client = $this->admin();
        $this->seed('statistics');
        $path = '/api/admin/modules/statistics/data';
        $body = ['name' => 'Statistics', 'total' => 1, 'active' => false];
        self::assertSame(403, $client->request('POST', $path, ['json' => $body, 'headers' => ['Origin' => 'https://foreign.invalid']])->getStatusCode());
        self::signInAs($client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $client->request('GET', $path)->getStatusCode());
        self::assertSame(403, $client->request('POST', $path, ['json' => $body, 'headers' => self::ORIGIN])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM insights_daily'));
    }

    private function assertRefusal(string $module, string $reason): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'Module data deletion refused.' === $record->message);
        $record = array_last($records);
        self::assertInstanceOf(LogRecord::class, $record);
        $context = $record->context;
        self::assertSame(['actor', 'module', 'reason'], array_keys($context));
        self::assertTrue(Uuid::isValid($context['actor']));
        self::assertSame($module, $context['module']);
        self::assertSame($reason, $context['reason']);
    }

    private function admin(bool $comments = false): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($comments) {
            $container = self::getContainer();
            $definitions = StarterModules::effective();
            $definitions['comments'] = [...($definitions['comments'] ?? self::fail()), 'available' => true];
            $states = $container->get(ModuleStates::class);
            self::assertInstanceOf(ModuleStates::class, $states);
            $container->set(ModuleGate::class, new ModuleGate($definitions, $states, new NullLogger()));
        }
        self::signInAs($client, self::staff('operator@example.org'));

        return $client;
    }

    private function seed(string $module): string
    {
        $id = Uuid::v7()->toRfc4122();
        $now = new \DateTimeImmutable('2030-01-01');
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        $hash = hash('sha256', $id);

        if ('customers' === $module) {
            return self::staff('customer@example.org', profiles: [Profile::Customer]);
        }

        if ('statistics' === $module) {
            self::db()->insert('insights_daily', ['day' => '2030-01-01', 'metric' => 'views', 'bucket' => 'all', 'hits' => 12]);

            return $id;
        }

        if ('contact' === $module) {
            $em->persist(new ContactRequest($id, 'Anne', 'anne@example.org', null, 'Question', 'en', ContactRequestStatus::New, $hash, $hash, [], $now));
            $em->persist(new ContactAttachment(Uuid::v7()->toRfc4122(), $hash, $hash, 'test.txt', 'text/plain', 10, $now, $id));
        } elseif ('newsletter' === $module) {
            $em->persist(new Subscriber($id, 'anne@example.org', 'en', 'v1', $now));
        } else {
            $em->persist(new Comment($id, Uuid::v7()->toRfc4122(), 'Post', 'en', null, AuthorKind::Guest, null, 'Anne', 'anne@example.org', 'Comment', $hash, CommentStatus::Pending, $now));
        }
        $em->flush();
        $em->clear();

        return $id;
    }
}
