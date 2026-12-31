<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Comment\Infrastructure\Persistence\EraseCommentData;
use App\Core\Comment\Infrastructure\Persistence\RetainedCommentData;
use App\Core\Contact\Infrastructure\Persistence\RetainedContactData;
use App\Core\Customers\Infrastructure\Persistence\RetainedCustomerData;
use App\Core\Identity\Infrastructure\Persistence\DoctrineCustomerAccountRecords;
use App\Core\Identity\Infrastructure\Persistence\EraseIdentityData;
use App\Core\Insights\Infrastructure\Persistence\EraseInsightsData;
use App\Core\Insights\Infrastructure\Persistence\RetainedStatisticsData;
use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Application\SweepLeftovers;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Persistence\DoctrineForgetMailRecords;
use App\Core\Mail\Infrastructure\Persistence\DoctrineModuleMailRecords;
use App\Core\Newsletter\Infrastructure\Persistence\EraseNewsletterMailData;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterData;
use App\Core\Newsletter\Infrastructure\Persistence\RetainedNewsletterMailData;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Mapping\Driver\SimplifiedXmlDriver;
use Doctrine\ORM\ORMSetup;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;

final class ModuleDataDeletionTest extends TestCase
{
    public function testAcceptedNamesMatchAllDisplayedModuleLabels(): void
    {
        $names = [];

        foreach (ModuleRegistry::all() as $id => $definition) {
            if ([] !== $definition->erasers) {
                self::assertNotEmpty($definition->probes);
                self::assertSame('statistics' !== $id, $definition->deletionRequiresPassword);
                $names[$id] = $definition->deletionLabels;
            }
        }

        $expected = [];

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $file = __DIR__ . '/../../../../frontend/libs/core/i18n/' . $locale . '/admin.json';
            $texts = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);

            foreach (['contact', 'newsletter', 'customers', 'customer_account', 'comments', 'statistics'] as $module) {
                $label = $texts['moduleNames'][$module];
                $expected[$module][$label] = true;
            }
        }
        self::assertEqualsCanonicalizing(array_keys($expected), array_keys($names));

        foreach ($expected as $module => $labels) {
            self::assertEqualsCanonicalizing(array_keys($labels), $names[$module]);
        }
    }

    public function testPreviewExcludesPendingUploadsStaffAndAnonymizedMail(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        foreach (['contact_request', 'newsletter_subscriber', 'newsletter_consent', 'newsletter_campaign_recipient'] as $table) {
            $db->executeStatement('CREATE TABLE ' . $table . ' (id TEXT)');
            $db->insert($table, ['id' => 'selected']);
        }
        $db->executeStatement('CREATE TABLE contact_attachment (contact_id TEXT)');
        $db->executeStatement("INSERT INTO contact_attachment VALUES (NULL), ('selected')");
        $db->executeStatement('CREATE TABLE app_user (id TEXT, profiles TEXT)');
        $db->executeStatement("INSERT INTO app_user VALUES ('staff', '[\"ROLE_ADMIN\"]'), ('mixed', '[\"ROLE_ADMIN\",\"ROLE_CUSTOMER\"]')");
        $db->executeStatement('CREATE TABLE invitation (id TEXT, entry TEXT)');
        $db->executeStatement("INSERT INTO invitation VALUES ('staff', 'admin'), ('customer', 'account')");
        $db->executeStatement('CREATE TABLE mail_intent (id TEXT, occasion TEXT, address TEXT)');
        $db->executeStatement("INSERT INTO mail_intent VALUES ('one', 'newsletter', 'a@example.org'), ('two', 'newsletter_confirm', 'anonymized:old'), ('three', 'other', 'a@example.org')");
        $contact = new RetainedContactData($db);
        self::assertTrue($contact->existsFor('contact'));
        self::assertSame(['enquiries' => 1, 'attachments' => 1], $contact->counts());
        self::assertSame(['enquiries' => 'selected'], iterator_to_array($contact->targets()));
        $eraser = new EraseIdentityData($db, static fn (string $id): never => throw new \LogicException('Unexpected customer erasure.'));
        $accounts = new DoctrineCustomerAccountRecords($db, $eraser);
        $customers = new RetainedCustomerData($accounts);
        self::assertSame(['customers' => 1, 'invitations' => 1], $customers->counts());
        self::assertSame(['customers' => 'mixed', 'invitations' => 'customer'], iterator_to_array($customers->targets()));
        $mail = new RetainedNewsletterMailData(new DoctrineModuleMailRecords($db, self::createStub(Transaction::class), self::createStub(ForgetMailRecords::class)));
        self::assertSame(['mail' => 'one'], iterator_to_array($mail->targets()));
        $delete = new ModuleDataDeletion([new RetainedNewsletterData($db), $mail, $contact], [], self::createStub(Transaction::class), self::createStub(MessageBusInterface::class), new NullLogger());
        self::assertSame(['subscribers' => 1, 'consents' => 1, 'recipients' => 1, 'mail' => 1], $delete->counts('newsletter'));
    }

    public function testNewsletterMailEraseChangesOnlyTheSelectedOccasionAndRecord(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $config = ORMSetup::createConfig(true);
        $config->enableNativeLazyObjects(true);
        $config->setMetadataDriverImpl(new SimplifiedXmlDriver([
            __DIR__ . '/../../../src/Core/Mail/Infrastructure/Persistence/Mapping' => 'App\Core\Mail\Domain',
        ]));
        $em = new EntityManager($db, $config);
        new SchemaTool($em)->createSchema(array_map($em->getClassMetadata(...), [MailIntent::class, MailArchive::class, MailEvent::class, MailDeliveryReport::class]));
        $transaction = new DoctrineTransaction($em);
        $jobs = self::createStub(MailContentErasures::class);
        $cleaner = new DrainMailContentErasures($jobs, self::createStub(MailSnapshotStore::class));
        $forget = new DoctrineForgetMailRecords($em, $jobs, $cleaner, $transaction, new ClientKey('test'), new NameBlockedAddresses([], self::createStub(MailIntents::class)));
        $records = new DoctrineModuleMailRecords($db, $transaction, $forget);
        $worker = new EraseNewsletterMailData($records);
        $probe = new RetainedNewsletterMailData($records);
        $queue = static function (string $kind, string $record, string $address) use ($em): string {
            $intent = MailIntent::queue($kind, $record, 'recipient', $address, ['subject' => 'test'], new \DateTimeImmutable());
            $em->persist($intent);

            return $intent->id;
        };
        $first = $queue('newsletter', 'shared', 'first@example.org');
        $second = $queue('newsletter', 'shared', 'second@example.org');
        $confirm = $queue('newsletter_confirm', 'shared', 'first@example.org');
        $other = $queue('newsletter', 'other', 'first@example.org');
        $contact = $queue('contact-operator', 'shared', 'first@example.org');
        $anonymous = $queue('newsletter_confirm', 'old', 'anonymized:old');
        $em->flush();
        $em->clear();
        self::assertSame(['mail' => 4], $probe->counts());
        self::assertEqualsCanonicalizing([$first, $second, $confirm, $other], iterator_to_array($probe->targets(), false));

        $rows = static fn (): array => $db->fetchAllAssociativeIndexed('SELECT id AS intent_key, * FROM mail_intent ORDER BY id');
        $expected = $rows();
        $writes = $db->fetchOne('SELECT total_changes()');

        foreach ([$contact, $anonymous, 'missing'] as $ignored) {
            self::assertTrue($worker->erase('newsletter', 'mail', $ignored));
            self::assertSame($writes, $db->fetchOne('SELECT total_changes()'), $ignored);
        }
        self::assertSame($expected, $rows());

        foreach ([[$first, $second], [$confirm], [$other]] as $group) {
            self::assertTrue($worker->erase('newsletter', 'mail', $group[0]));

            foreach ($group as $id) {
                $row = $expected[$id];
                $expected[$id]['address'] = 'anonymized:' . hash('sha256', $row['occasion'] . ':' . $row['record_id']);
                $expected[$id]['payload'] = null;
                $expected[$id]['status'] = 'cancelled';
            }
            self::assertSame($expected, $rows());
        }
        self::assertSame(['mail' => 0], $probe->counts());
        self::assertSame([], iterator_to_array($probe->targets()));
        self::assertTrue($probe->existsFor('newsletter'));
    }

    public function testStatisticsWorkerPreservesCountersChangedSinceConfirmation(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE insights_daily (day TEXT, metric TEXT, bucket TEXT, hits INTEGER)');
        $db->executeStatement("INSERT INTO insights_daily VALUES ('2030-01-01', 'views', 'one', 5), ('2030-01-01', 'views', 'two', 2)");
        $statistics = new RetainedStatisticsData($db);
        $keys = iterator_to_array($statistics->targets(), false);
        self::assertSame(['counters' => 2], $statistics->counts());
        $db->executeStatement("UPDATE insights_daily SET hits = hits + 1 WHERE bucket = 'two'");
        $worker = new EraseInsightsData($db);

        foreach ($keys as $key) {
            $worker->erase('statistics', 'counters', $key);
        }
        self::assertSame(['two'], $db->fetchFirstColumn('SELECT bucket FROM insights_daily'));
    }

    public function testRetryUsesTheOriginalSelectionAndRollsBackOnlyTheFailedTarget(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE post_comment (id TEXT PRIMARY KEY, parent_id TEXT, author_email TEXT)');

        for ($i = 1; $i <= 51; ++$i) {
            $db->insert('post_comment', ['id' => (string) $i]);
        }
        $em = self::createStub(EntityManagerInterface::class);
        $em->method('getConnection')->willReturn($db);
        $em->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $db->transactional($work(...)));
        $bus = self::createMock(MessageBusInterface::class);
        $batches = [];
        $bus->expects(self::exactly(2))->method('dispatch')->willReturnCallback(static function (EraseModuleBatch $batch) use (&$batches): Envelope {
            $batches[] = $batch;

            return new Envelope($batch);
        });
        $transaction = new DoctrineTransaction($em);
        $delete = new ModuleDataDeletion([new RetainedCommentData($db)], [new EraseCommentData($db, $transaction, new CommentNotices($db, self::createStub(MailHistory::class), self::createStub(ForgetMailRecords::class), new SweepLeftovers(self::createStub(IsolatedTransaction::class), new NullLogger())))], $transaction, $bus, new NullLogger());
        self::assertTrue($delete->request('comments', 'operator', 51));
        self::assertSame(['comments' => 51], $delete->counts('comments'));
        $db->insert('post_comment', ['id' => 'later', 'parent_id' => '1']);
        $failed = $batches[0]->targets[9][1];
        $db->insert('post_comment', ['id' => 'child', 'parent_id' => $failed]);
        $db->executeStatement('CREATE TRIGGER refuse BEFORE DELETE ON post_comment WHEN OLD.id = ' . $db->quote($failed) . " BEGIN SELECT RAISE(ABORT, 'stop'); END");

        try {
            $delete($batches[0]);
            self::fail('Expected the batch to fail.');
        } catch (\Doctrine\DBAL\Exception) {
            self::assertSame(['comments' => 44], $delete->counts('comments'));
            self::assertSame($failed, $db->fetchOne("SELECT parent_id FROM post_comment WHERE id = 'child'"));
        }
        $db->executeStatement('DROP TRIGGER refuse');

        foreach ($batches as $batch) {
            $delete($batch);
            $delete($batch);
        }
        self::assertSame([
            ['id' => 'child', 'parent_id' => null],
            ['id' => 'later', 'parent_id' => null],
        ], $db->fetchAllAssociative('SELECT id, parent_id FROM post_comment ORDER BY id'));
    }
}
