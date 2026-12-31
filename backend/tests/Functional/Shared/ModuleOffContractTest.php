<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;

use App\Core\Blog\Infrastructure\Scheduler\PromoteScheduledLanguages;
use App\Core\Contact\Application\ContactRequestReceived;
use App\Core\Contact\Infrastructure\Scheduler\ImportContactRepliesTask;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Messenger\ArchiveMailIntentHandler;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Tests\Support\AllTables;
use App\Tests\Support\MailWorker;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\ProjectModuleReach;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StarterModules;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Monolog\Level;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Stamp\HandledStamp;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Transport\TransportInterface;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;
use Symfony\Component\Routing\RouterInterface;
use Symfony\Component\Scheduler\Event\PreRunEvent;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;
use Symfony\Component\Scheduler\Schedule;
use Symfony\Component\Scheduler\Trigger\PeriodicalTrigger;

/**
 * Backend half of R-42-14 for modules with route gates; privacy duties stay exempt. The modules are those of the
 * effective manifest, so the pipeline of a build-out runs the contract over its own modules as well (R-42-13).
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
#[Group('critical')]
final class ModuleOffContractTest extends ApiTestCase
{
    use AllTables;
    use NewsletterSignups;
    use ProjectModuleReach;

    private const string PENDING_SUBSCRIBER = '019a0000-0000-7000-8000-000000000001';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function modules(): iterable
    {
        foreach (self::manifest() as $id => $module) {
            if (!$module['core'] && [] !== $module['routes']) {
                yield $id => [$id];
            }
        }
    }

    public function testCustomerAreaHasNoPublicRoutesBeforeTheSwitch(): void
    {
        $client = self::createClient();

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            self::assertFalse(str_starts_with($route->getPath(), '/api/customer/'), $route->getPath());
        }

        foreach (['/api/customer/me', '/api/customer/addresses'] as $path) {
            self::assertSame(404, $client->request('GET', $path)->getStatusCode());
        }
    }

    public function testBlogScheduleFollowsTheModuleSwitch(): void
    {
        foreach ([false, true] as $enabled) {
            self::getContainer()->get(ModuleStates::class)->save('blog', $enabled);
            self::assertSame($enabled, $this->scheduled(PromoteScheduledLanguages::class));
        }
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testWorkersCheckTheEffectiveChoiceAtDelivery(bool $dependency): void
    {
        $container = self::getContainer();
        $states = $container->get(ModuleStates::class);
        $definitions = StarterModules::effective();
        $definitions['contact'] = [...($definitions['contact'] ?? self::fail()), 'requires' => ['blog']];
        $container->set(ModuleGate::class, new ModuleGate($definitions, $states, new NullLogger()));
        $message = new ContactRequestReceived('019a0000-0000-7000-8000-000000000001');
        $bus = $container->get('event.bus');

        foreach ([false, true] as $enabled) {
            $states->save($dependency ? 'blog' : 'contact', $enabled);
            $result = $bus->dispatch(new Envelope($message, [new ReceivedStamp('async')]));
            $records = array_filter($container->get('monolog.handler.main')->getRecords(), static fn (LogRecord $record): bool => 'Module message skipped.' === $record->message);
            self::assertCount(1, $records);
            self::assertSame(Level::Notice, array_first($records)?->level);
            self::assertSame(['class' => ContactRequestReceived::class, 'module' => 'contact'], array_first($records)->context);
            self::assertSame($enabled, null !== $result->last(HandledStamp::class));
            self::assertSame($enabled, $this->scheduled(ImportContactRepliesTask::class));
            self::assertSame($enabled, $this->scheduled($message));
        }
    }

    #[DataProvider('modules')]
    public function testOffModuleBlocksFeatureRoutesActionsAndScheduledEffects(string $id): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $modules = self::manifest();
        $container->get(ModuleStates::class)->save($id, false);
        $db = $container->get(Connection::class);
        // Taken before the first request: a request that changes data and then answers 404 breaks the contract too.
        $before = $this->persistedWith($db);
        $unknown = $client->request('GET', '/api/unknown-module-contract')->getContent(false);
        $tested = 0;

        // The gate also protects a module before its first real operation has shipped.
        foreach ($modules[$id]['routes'] as $prefix) {
            $path = $prefix . '/_module_off_probe';
            $response = $client->request('GET', $path);
            self::assertSame(404, $response->getStatusCode(), $path);
            ++$tested;
        }

        foreach ($container->get(RouterInterface::class)->getRouteCollection() as $route) {
            $path = $route->getPath();

            if (!$container->get(ModuleGate::class)->allowsPath($path, $route->getMethods()[0] ?? 'GET')) {
                $path = preg_replace('/\\{[^}]+\\}/', 'unknown', $path) ?? $path;
                $response = $client->request($route->getMethods()[0] ?? 'GET', $path);
                self::assertSame(404, $response->getStatusCode(), $path);

                if (str_starts_with($path, '/api/')) {
                    self::assertSame($unknown, $response->getContent(false), $path);
                }
                ++$tested;
            }
        }
        self::assertGreaterThan(0, $tested);

        foreach (Profile::cases() as $profile) {
            self::assertSame([], array_intersect(array_diff($modules[$id]['actions'], $modules[$id]['always_actions']), $container->get(PermissionCatalog::class)->actionsFor($profile)));
        }

        foreach ($modules[$id]['scheduler_tasks'] as $task) {
            $run = $container->get($task);
            self::assertIsCallable($run);
            self::assertFalse($this->scheduled($task));
            $container->get('messenger.bus.default')->dispatch(new ServiceCallMessage($task));
        }

        self::assertSame($before, $this->persisted($db));

        foreach ($modules[$id]['retention_tasks'] ?? [] as $task) {
            self::assertTrue($this->scheduled($task), $task);
            $run = $container->get($task);
            self::assertIsCallable($run);
            $run();
        }

        if ('statistics' === $id) {
            // Only expired aggregates may disappear. Recent aggregates, queues and mail stay intact.
            $cutoff = $container->get(\App\Core\Shared\Application\Clock::class)->now()->modify('-' . $container->get(\App\Core\Shared\Application\UsagePolicy::class)->retentionDays() . ' days')->format('Y-m-d');
            $before['insights_daily'] = array_values(array_filter($before['insights_daily'], static fn (array $row): bool => $row['day'] >= $cutoff));
            self::assertSame($before, $this->persisted($db));
        }
    }

    public function testTheComparisonOfPersistedDataSeesAnUpdateAndADeletion(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $before = $this->persistedWith($db);

        $db->update('insights_daily', ['hits' => 8], ['day' => '2000-01-01']);
        $updated = $this->persisted($db);
        $db->delete('newsletter_subscriber', ['id' => self::PENDING_SUBSCRIBER]);

        self::assertNotSame($before['insights_daily'], $updated['insights_daily']);
        self::assertNotSame($updated['newsletter_subscriber'], $this->persisted($db)['newsletter_subscriber']);
        self::assertArrayHasKey('messenger_messages', $before);
    }

    public function testAProjectModuleThatIsOffKeepsNoOperationAndNoAction(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $modules = self::manifest();

        foreach (array_filter(array_keys($modules), ProjectNamespace::reserves(...)) as $id) {
            self::getContainer()->get(ModuleStates::class)->save($id, false);
        }

        self::assertSame([], $this->reachable($client, $modules));
    }

    public function testEveryOperationOfAProjectModuleLiesUnderItsGatedPrefixes(): void
    {
        $routes = self::getContainer()->get(RouterInterface::class)->getRouteCollection();

        self::assertSame([], $this->ungated(self::manifest(), $routes));
    }

    public function testAnOperationOutsideThePrefixesOfItsProjectModuleIsReported(): void
    {
        $modules = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', \dirname(__DIR__, 2) . '/Fixtures/modules-project.yaml');
        $routes = new RouteCollection();
        $routes->add('gated', new Route('/api/admin/project/probe/items', ['_controller' => 'App\\Project\\Probe\\Items::list']));
        $routes->add('resource', new Route('/api/admin/project/probe/notes', ['_api_resource_class' => 'App\\Project\\Probe\\Note']));
        $routes->add('stray', new Route('/api/admin/probe-export', ['_controller' => 'App\\Project\\Probe\\Export']));
        $routes->add('neighbour', new Route('/api/admin/other', ['_controller' => 'App\\Project\\ProbeTools\\Other']));
        $routes->add('starter', new Route('/api/admin/project/probe', ['_controller' => 'App\\Core\\Site\\Presentation\\Probe']));

        self::assertSame(['gated', 'resource', 'stray', 'starter'], array_keys($this->operationsOf('probe', $modules['project_probe'], $routes)));
        self::assertSame(['stray'], $this->ungated($modules, $routes));
    }

    /** @return iterable<string, array{string, bool}> */
    public static function newsletterJobs(): iterable
    {
        foreach (['newsletter', 'newsletter_confirm'] as $occasion) {
            yield $occasion => [$occasion, false];

            yield $occasion . ' failed retry' => [$occasion, true];
        }
    }

    #[DataProvider('newsletterJobs')]
    public function testNewsletterJobsAreHeldWithAMessageAndResumeAfterReactivation(string $occasion, bool $failedRetry): void
    {
        $client = $this->signupClient();
        $container = self::getContainer();
        MailWorker::settings($container);
        $db = $container->get(Connection::class);

        if ('newsletter_confirm' === $occasion) {
            $this->signup($client, $this->signupPayload('pending@example.org'));
            self::assertResponseStatusCodeSame(202);
            $message = new SendMailIntent((string) $db->fetchOne('SELECT id FROM mail_intent'));
        } else {
            $message = MailWorker::queue($container, fields: ['markdown' => 'Hello', 'subject' => 'News', 'unsubscribeUrl' => 'https://example.org/newsletter/unsubscribe/token'], occasion: $occasion);
            $container->get(\Symfony\Component\Messenger\MessageBusInterface::class)->dispatch($message);
        }
        $states = $container->get(ModuleStates::class);
        $states->save('newsletter', false);
        $transport = $container->get('messenger.transport.async');
        self::assertInstanceOf(TransportInterface::class, $transport);
        $messages = iterator_to_array($transport->get());
        self::assertCount(1, $messages);

        if ($failedRetry) {
            $transport->ack($messages[0]);
            $db->update('mail_intent', ['status' => 'failed', 'attempts' => 3], ['id' => $message->intentId]);
            $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
            MailWorker::retryFromFailed($container, $message, new RecordingTransport());
            $messages = iterator_to_array($transport->get());
            self::assertCount(1, $messages, 'A manual retry is requeued even while off.');
        }
        $server = new RecordingTransport();
        $log = new \Monolog\Handler\TestHandler();
        $handler = MailWorker::handler($container, $server, loggerOverride: new \Monolog\Logger('test', [$log]));
        $handler($message);
        $transport->ack($messages[0]);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(0, $intent->attempts());
        self::assertNull($intent->budgetedAt());
        self::assertSame(0, $container->get(QueueBacklog::class)->queued());
        self::assertSame([], $server->accepted);
        self::assertSame('module_off', $log->getRecords()[0]->context['result']);
        $row = $db->fetchAssociative('SELECT headers, available_at FROM messenger_messages');
        self::assertIsArray($row, 'The held intent always has a delayed replacement message.');
        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        $availableAt = new \DateTimeImmutable((string) $row['available_at'])->getTimestamp();
        self::assertGreaterThanOrEqual(time() + 59, $availableAt);
        self::assertLessThanOrEqual(time() + 61, $availableAt);

        // The real admission paths share this backlog: held jobs cannot starve contact or identity mails.
        $queue = $container->get(QueueBacklog::class);
        $settings = new \App\Tests\Support\FixedAntiSpamSettings(queueMax: 1);
        $budget = new \App\Core\Shared\Application\AntiSpam\BudgetCheck($container->get(\App\Core\Shared\Application\AntiSpam\IntakeCounter::class), $queue, $settings, $container->get(\App\Core\Shared\Application\Clock::class));
        $submission = new \App\Core\Shared\Application\AntiSpam\Submission('contact', '198.51.100.2', 'visitor@example.org', '', null, []);
        $admission = new \App\Core\Identity\Application\MailAdmission(
            $container->get(\App\Core\Mail\Application\MailDispatcher::class),
            $queue,
            $settings,
            $container->get(\App\Core\Shared\Application\Transaction::class),
            $container->get('app.limiter_lock_factory'),
            $container->get(\App\Core\Identity\Application\ResetMailRecords::class),
            $container->get(\App\Core\Mail\Application\MailHistory::class),
        );
        $notice = new \App\Core\Shared\Application\NotificationRequest('password-reset', 'new-system-notice', 'user', 'user@example.org', 'en', new \App\Core\Shared\Application\BrandingSnapshot('Example', 'en', ['en']));
        self::assertNull($budget->check($submission), 'Contact admission ignores the held newsletter queue.');
        self::assertTrue($admission->fits([$notice]), 'System admission ignores the held newsletter queue.');
        $contact = MailWorker::queue($container);
        self::assertSame(1, $container->get(QueueBacklog::class)->queued());
        self::assertEquals(\App\Core\Shared\Application\AntiSpam\Verdict::budgetExceeded(\App\Core\Shared\Application\AntiSpam\BudgetCheck::RETRY_AFTER, 'queue'), $budget->check($submission));
        self::assertFalse($admission->fits([$notice]), 'Ordinary queued mail still uses admission capacity.');
        $handler($contact);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $contact)->status());
        self::assertCount(1, $server->accepted);

        $states->save('newsletter', true);
        self::assertSame(1, $container->get(QueueBacklog::class)->queued(), 'Reactivation restores admission accounting.');
        // Release the delayed copy without a minute-long sleep; process and acknowledge that very message.
        $db->executeStatement("UPDATE messenger_messages SET available_at = '2000-01-01 00:00:00'");
        $messages = iterator_to_array($transport->get());
        self::assertCount(1, $messages);
        self::assertInstanceOf(SendMailIntent::class, $messages[0]->getMessage());

        $handler($messages[0]->getMessage());
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
        self::assertCount(2, $server->accepted);
        $transport->ack($messages[0]);
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        self::assertSame(0, $container->get(QueueBacklog::class)->queued());
    }

    public function testPendingArchiveIsProcessedWhileNewsletterIsOff(): void
    {
        $container = self::getContainer();
        $container->get(ModuleStates::class)->save('newsletter', false);
        $now = new \DateTimeImmutable('2031-03-04');
        $account = \App\Core\Mail\Domain\MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'imap', 'password' => null], $now, 'admin');
        $account->markVerified('imap');
        $container->get(\App\Core\Mail\Application\MailAccounts::class)->save($account);
        $intent = \App\Core\Mail\Domain\MailIntent::queue('newsletter', MailWorker::RECORD_ID, 'subscriber', 'accepted@example.org', ['sender' => ['copyMode' => 'imap', 'sentFolder' => 'Sent', 'imapVerified' => true, 'imapAccountId' => $account->id, 'imapAccountVersion' => 1, 'imapFingerprint' => $account->imapFingerprint()]], $now);
        $intent->claim('smtp-worker', $now, 60);
        $intent->prepare('2031/03/' . $intent->id . '.eml', str_repeat('a', 64), str_repeat('b', 64), 10, '<accepted@basic.invalid>', 'News');
        $archive = \App\Core\Mail\Domain\MailArchive::forAccepted($intent, $now);
        $intent->accept($now);
        self::assertSame('pending', $archive->status());
        $em = $container->get(\Doctrine\ORM\EntityManagerInterface::class);
        $em->persist($intent);
        $em->persist($archive);
        $em->flush();
        $mailbox = self::createMock(\App\Core\Mail\Application\SentMailbox::class);
        $mailbox->expects(self::once())->method('search')->with(self::anything(), 'Sent', '<accepted@basic.invalid>')->willReturn(new \App\Core\Mail\Application\SentMailboxResult('found', 7, 42));
        $mailbox->expects(self::never())->method('append');
        $container->set(\App\Core\Mail\Application\SentMailbox::class, $mailbox);
        $db = $container->get(Connection::class);
        $container->get(ArchiveMailIntentHandler::class)(new ArchiveMailIntent($intent->id));
        self::assertSame('stored', $db->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$archive->id]));
        self::assertSame('accepted', $db->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intent->id]), 'Filing never changes SMTP acceptance.');
    }

    public function testContactReplyImportLeavesTheMailboxAndCursorUntouchedWhileOffAndResumes(): void
    {
        $container = self::getContainer();
        $states = $container->get(ModuleStates::class);
        $states->save('contact', false);
        $cursors = $container->get(\App\Core\Contact\Application\ContactImportCursors::class);
        $cursor = new \App\Core\Contact\Application\ContactImportCursor(str_repeat('a', 64), 42, 7, 2, 1, 0, new \DateTimeImmutable('2031-03-01'));
        $cursors->save($cursor);
        $mailbox = self::createMock(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->expects(self::once())->method('sourceKey')->willReturn($cursor->sourceKey);
        $mailbox->expects(self::once())->method('read')->with(42, 7, 50)->willReturnCallback(static function () use ($states, $cursor): \App\Core\Mail\Application\InboundBatch {
            self::assertTrue($states->active('contact'), 'No mailbox access before reactivation.');

            return new \App\Core\Mail\Application\InboundBatch($cursor->sourceKey, null, 42, [], 8, false, false);
        });
        $container->set(\App\Core\Contact\Application\IncomingReplies::class, $mailbox);
        $task = new ServiceCallMessage(ImportContactRepliesTask::class);
        $bus = $container->get('messenger.bus.default');
        $bus->dispatch($task);
        self::assertEquals($cursor, $cursors->latest(), 'Off does not advance or record a failure on the cursor.');
        $states->save('contact', true);
        $bus->dispatch($task);
        self::assertSame(8, $cursors->latest()?->lastUid, 'Reactivation resumes scanning from the stored cursor.');
    }

    public function testPublicPrivacyRoutesKeepTheirEffectsWhileNewsletterIsOff(): void
    {
        $client = $this->signupClient();
        $this->signup($client, $this->signupPayload('pending@example.org'));
        $token = $this->confirmationToken('pending@example.org');
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber');
        $tokens = self::getContainer()->get(\App\Core\Newsletter\Application\NewsletterTokens::class);
        $unsubscribe = $tokens->unsubscribeToken($id);
        $preferences = $tokens->preferencesToken($id);
        self::getContainer()->get(ModuleStates::class)->save('newsletter', false);

        self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $token]])->getStatusCode());
        self::assertSame('confirmed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'));
        $response = $client->request('POST', '/api/newsletter/preferences/read', ['json' => ['token' => $preferences]]);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame('confirmed', $response->toArray()['status']);
        self::assertSame(204, $client->request('POST', '/api/newsletter/preferences', ['json' => ['token' => $preferences, 'locale' => 'de', 'lists' => []]])->getStatusCode());
        self::assertSame('de', self::db()->fetchOne('SELECT locale FROM newsletter_subscriber'));
        $path = '/newsletter/unsubscribe/' . $unsubscribe;
        self::assertSame(303, $client->request('GET', $path)->getStatusCode());
        self::assertSame(303, $client->request('HEAD', $path)->getStatusCode());
        self::assertSame('confirmed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'), 'GET and HEAD never change consent.');
        $browser = $client->getKernelBrowser();
        $browser->request('POST', $path, ['List-Unsubscribe' => 'One-Click']);
        self::assertSame(200, $browser->getResponse()->getStatusCode());
        self::assertSame('unsubscribed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'));
        // The page's JSON action also performs a real unsubscribe (not just a successful idempotent answer).
        self::db()->executeStatement("UPDATE newsletter_subscriber SET status = 'confirmed'");
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $unsubscribe]])->getStatusCode());
        self::assertSame('unsubscribed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'));

        foreach ([['GET', '/api/newsletter/lists'], ['POST', '/api/newsletter/subscribe'], ['POST', '/newsletter/subscribe']] as [$method, $path]) {
            self::assertSame(404, $client->request($method, $path)->getStatusCode(), $path);
        }
    }

    private function scheduled(string|object $task): bool
    {
        $context = new MessageContext('default', 'test', new PeriodicalTrigger(60), new \DateTimeImmutable());
        $event = new PreRunEvent(new Schedule(), $context, \is_string($task) ? new ServiceCallMessage($task) : $task);
        self::getContainer()->get('event_dispatcher')->dispatch($event);

        return !$event->shouldCancel();
    }

    /**
     * Data that an unguarded task or request of a module would change (expired aggregates, a pending subscriber, a due
     * campaign), then what is persisted.
     *
     * @return array<string, list<array<string, mixed>>>
     */
    private function persistedWith(Connection $db): array
    {
        $db->insert('insights_daily', ['day' => '2000-01-01', 'metric' => 'views', 'bucket' => 'total', 'hits' => 7]);
        $today = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->format('Y-m-d');
        $db->insert('insights_daily', ['day' => $today, 'metric' => 'views', 'bucket' => 'total', 'hits' => 11]);
        $em = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $then = new \DateTimeImmutable('2000-01-01');
        $em->persist(new \App\Core\Newsletter\Domain\Subscriber(self::PENDING_SUBSCRIBER, 'pending@example.invalid', 'en', 'v1', $then));
        $campaign = new \App\Core\Newsletter\Domain\Campaign('019a0000-0000-7000-8000-000000000002', 'Due campaign', [], 'admin', $then);
        $campaign->schedule(new \DateTimeImmutable('2000-01-02'), 0, 'admin', $then);
        $em->persist($campaign);
        $em->flush();

        return $this->persisted($db);
    }

    /**
     * The rows of the modules, the mail outbox and the queue: values, not counts, so an update or a deletion shows.
     *
     * @return array<string, list<array<string, mixed>>>
     */
    private function persisted(Connection $db): array
    {
        $rows = [];

        foreach (self::allTables($db) as $table) {
            $ofModules = str_starts_with($table, 'newsletter_') || 'insights_daily' === $table || str_starts_with($table, 'project_');

            if ($ofModules || str_starts_with($table, 'mail_') || 'messenger_messages' === $table) {
                $rows[$table] = TableSnapshot::table($db, $table);
            }
        }

        return $rows;
    }

    /**
     * Deliberately the PROJECT's effective manifest, not the pinned view the test kernel runs on (#2111): the modules
     * under test are the ones the project configures. The application under test still has the starter modules
     * available (the pin), so the contract is exercised by switching each module off through its stored state.
     *
     * @return array<string, ModuleDefinition>
     */
    private static function manifest(): array
    {
        $config = \dirname(__DIR__, 3) . '/config';

        return ModuleManifest::load($config . '/modules.yaml', $config . '/project/modules.yaml');
    }

    /**
     * The operations of a project module that do not lie under one of its prefixes: such an operation would stay
     * reachable while the module is off.
     *
     * @param array<string, ModuleDefinition> $modules
     *
     * @return list<string> route names
     */
    private function ungated(array $modules, RouteCollection $routes): array
    {
        $ungated = [];

        foreach ($modules as $id => $module) {
            $name = ProjectNamespace::nameOf($id);

            foreach (null === $name ? [] : $this->operationsOf($name, $module, $routes) as $routeName => $route) {
                $path = $route->getPath();

                if (!array_any($module['routes'], static fn (string $prefix): bool => $path === $prefix || str_starts_with($path, $prefix . '/'))) {
                    $ungated[] = $routeName;
                }
            }
        }

        return $ungated;
    }
}
