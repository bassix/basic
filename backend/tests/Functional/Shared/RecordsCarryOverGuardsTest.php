<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Persistence\CarriedEnquiries;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonMentions;
use App\Core\Customers\Infrastructure\Persistence\CarriedCustomers;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Persistence\CarriedStaff;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Infrastructure\Persistence\CarriedSubscribers;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasureLog;
use App\Core\Shared\Application\Records\ExportRecords;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\RecordExporter;
use App\Core\Shared\Infrastructure\Records\RecordFileWriter;
use App\Core\Shared\Infrastructure\Records\SnapshotLease;
use App\Core\Shared\Presentation\Console\ExportRecordsCommand;
use App\Core\Shared\Presentation\Console\ImportRecordsCommand;
use App\Tests\Support\CarryOver;
use App\Tests\Support\DeclaredRecords;
use App\Tests\Support\FixedClock;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** One case for every guard of the export and the import (#2600): what stops them, and that nothing has changed afterwards. */
#[Group('critical')]
final class RecordsCarryOverGuardsTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public function testASignUpThatWasNeverConfirmedStaysBehindInEveryState(): void
    {
        $this->empty();
        $states = [
            'waiting'     => ['pending', null, null, false],
            'expired'     => ['trash', 'pending', null, false],
            'deactivated' => ['deactivated', null, 'pending', false],
            'both'        => ['trash', 'deactivated', 'pending', false],
            'old-row'     => ['deactivated', null, null, false],
            'binned'      => ['trash', 'active', null, true],
            'blocked'     => ['deactivated', null, 'active', true],
        ];

        foreach ($states as $name => [$status, $prior, $from, $password]) {
            $id = self::staff($name . '@example.org', profiles: [Profile::Customer]);
            self::db()->update('app_user', ['status' => $status, 'prior_status' => $prior, 'deactivated_from' => $from, 'registered_at' => '2031-02-01 10:00:00'] + ($password ? [] : ['password_hash' => null]), ['id' => $id]);
        }
        $export = $this->export();
        self::assertContains(['table' => 'app_user', 'count' => 5, 'reason' => 'sign-ups of customers who never confirmed their address'], $export->left);

        $this->rebuild();
        $this->import((string) $export->path);
        self::assertSame(['binned@example.org' => 'trash', 'blocked@example.org' => 'trash'], self::db()->fetchAllKeyValue('SELECT p.email, c.status FROM customer c JOIN customer_person p ON p.customer_id = c.id ORDER BY p.email'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
    }

    public function testInvitedCustomersArriveAsInvitedWithTheDateOfTheInvitation(): void
    {
        $this->empty();
        $admin = self::staff('admin@example.org');
        $ids = [
            'invited@example.org' => self::staff('invited@example.org', profiles: [Profile::Customer]),
            'team@example.org'    => self::staff('team@example.org', profiles: [Profile::Editorial, Profile::Customer]),
            'binned@example.org'  => self::staff('binned@example.org', profiles: [Profile::Customer]),
            'guest@example.org'   => self::staff('guest@example.org', profiles: [Profile::Customer]),
        ];

        foreach ($ids as $email => $id) {
            $binned = 'binned@example.org' === $email;
            self::db()->update('app_user', ['status' => $binned ? 'trash' : 'pending', 'prior_status' => $binned ? 'pending' : null, 'password_hash' => null, 'display_name' => 'Kim Example', 'locale' => 'pl'], ['id' => $id]);

            foreach (['2031-02-01 09:00:00', '2031-02-10 09:00:00'] as $at) {
                self::sample(self::db(), 'invitation', ['user_id' => $id, 'purpose' => 'invite', 'created_by' => $admin, 'created_at' => $at]);
            }
            self::sample(self::db(), 'invitation', ['user_id' => $id, 'purpose' => 'reset', 'created_at' => '2031-02-20 09:00:00']);
        }
        ['customer' => $guest, 'person' => $known] = self::customerSample('guest@example.org', person: ['first_name' => 'Kim', 'last_name' => 'Other', 'locale' => 'de']);
        $export = $this->export();
        self::assertSame([], array_filter($export->left, static fn (array $left): bool => 'app_user' === $left['table']), 'nobody of them is a sign-up');
        self::assertContains('Invited customers whose link stops working: 3. Send the invitations again.', $export->hints);

        $this->rebuild();
        $import = $this->import((string) $export->path);
        $people = array_column(self::db()->fetchAllAssociative('SELECT p.id, p.customer_id, p.email, p.last_name, c.status, p.profile_source, a.id AS account, a.status AS state, a.invited_at, a.password_hash FROM customer c JOIN customer_person p ON p.customer_id = c.id JOIN customer_account a ON a.person_id = p.id'), null, 'email');
        self::assertEqualsCanonicalizing(array_keys($ids), array_keys($people));

        foreach ($people as $email => $row) {
            self::assertSame(['invited', '2031-02-10 09:00:00', null], [$row['state'], substr((string) $row['invited_at'], 0, 19), $row['password_hash']], $email);
            self::assertSame('binned@example.org' === $email ? 'trash' : 'active', $row['status'], $email);
        }
        self::assertSame([$ids['invited@example.org'], $ids['invited@example.org'], 'Kim Example', 'staff'], [$people['invited@example.org']['id'], $people['invited@example.org']['account'], $people['invited@example.org']['last_name'], $people['invited@example.org']['profile_source']]);
        self::assertNotSame($ids['team@example.org'], $people['team@example.org']['account'], 'the team member keeps the id');
        self::assertSame([$known, $guest, 'Other'], [$people['guest@example.org']['id'], $people['guest@example.org']['customer_id'], $people['guest@example.org']['last_name']]);
        self::assertSame(3, $import->notes[CarriedCustomers::INVITED]['count'], 'nobody invites the one in the trash');
        self::assertSame([$guest . ': Kim Example, pl'], $import->notes[CarriedCustomers::OTHER_NAME]['items'], 'what the existing customer does not take over is listed');
        self::assertStringNotContainsString('Kim', serialize($this->logged), 'and never logged');

        // Erased after the export: the name is not even listed.
        self::getContainer()->get(FilesystemAccountErasureLedger::class)->record($ids['guest@example.org'], new \DateTimeImmutable('2031-03-02 10:00:00'));
        $this->rebuild();
        $import = $this->import((string) $export->path);
        self::assertArrayNotHasKey(CarriedCustomers::OTHER_NAME, $import->notes);
        self::assertSame(2, $import->notes[CarriedCustomers::INVITED]['count']);
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
    }

    public function testAPersonKeepsTheirOneAccountAndANameCannotSteerTheTerminal(): void
    {
        $this->empty();
        ['customer' => $customer, 'person' => $person] = self::customerSample('kim@example.org', person: ['first_name' => 'Kim', 'last_name' => 'Other', 'locale' => 'de']);
        self::sample(self::db(), 'customer_account', ['person_id' => $person, 'status' => 'active']);
        self::db()->update('app_user', ['status' => 'pending', 'password_hash' => null, 'display_name' => "Kim \e[2JExample", 'locale' => 'de'], ['id' => self::staff('kim@example.org', profiles: [Profile::Customer])]);
        $path = (string) $this->export()->path;

        $this->rebuild();
        $import = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find('app:records:import'));
        self::assertSame(0, $import->execute(['file' => $path]));
        self::assertSame(['active'], self::db()->fetchFirstColumn('SELECT status FROM customer_account'), 'the invitation adds no second account');
        self::assertStringContainsString($customer . ': Kim  [2JExample', $import->getDisplay());
        self::assertStringNotContainsString("\e", $import->getDisplay());
    }

    public function testAFileThatCannotBeReadBackIsNoExport(): void
    {
        $this->empty();
        $own = self::getContainer()->get(FieldSealer::class);
        $this->sealer = new readonly class($own) implements FieldSealer {
            public function __construct(private FieldSealer $own)
            {
            }

            public function seal(string $plain): string
            {
                return $this->own->seal('another key than the one of the file' . $plain);
            }

            public function open(string $sealed): string
            {
                return $this->own->open($sealed);
            }
        };
        $this->assertRefused('damaged or incomplete', fn (): RecordReport => $this->exporter()->export(false));
        self::assertSame([], glob($this->root . '/carry-over/*'), 'the operator never gets a file that does not open');
    }

    public function testABlockedOrErasedAccountMeansThePersonWithTheSameAddressToo(): void
    {
        $this->empty();
        $people = $accounts = [];

        foreach (['blocked@example.org' => 'deactivated', 'fine@example.org' => 'active'] as $email => $status) {
            $accounts[$email] = self::staff($email, $status, [Profile::Customer]);
            $people[$email] = self::customerSample($email)['person'];
        }
        $path = (string) $this->export()->path;
        $this->rebuild();
        $this->import($path);

        self::assertSame(['blocked@example.org' => 'trash', 'fine@example.org' => 'active'], self::db()->fetchAllKeyValue('SELECT p.email, c.status FROM customer c JOIN customer_person p ON p.customer_id = c.id ORDER BY p.email'));
        self::assertEquals($people, self::db()->fetchAllKeyValue('SELECT email, id FROM customer_person'), 'nobody arrives twice');
        self::assertNotNull(self::db()->fetchOne("SELECT trashed_at FROM customer WHERE status = 'trash'"));

        // The log names the account, the person has another id.
        self::getContainer()->get(FilesystemAccountErasureLedger::class)->record($accounts['fine@example.org'], new \DateTimeImmutable('2031-03-02 10:00:00'));
        $this->rebuild();
        self::assertSame(1, $this->import($path)->forgotten);
        self::assertSame(['blocked@example.org'], self::db()->fetchFirstColumn('SELECT email FROM customer_person'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), 'The private customer goes with the person.');
    }

    public function testMissingFilesStopTheExportUntilTheyAreAcceptedAndStayNamed(): void
    {
        $this->empty();
        $there = Uuid::v7()->toRfc4122();
        $gone = Uuid::v7()->toRfc4122();

        foreach ([$there, $gone] as $id) {
            self::sample(self::db(), 'contact_attachment', ['id' => $id]);
        }
        new Filesystem()->dumpFile($this->root . '/attachments/' . $there, 'content');
        $this->assertRefused('contact-attachments/' . $gone, fn (): RecordReport => $this->export());
        $this->assertRefused('--accept=missing-files', fn (): RecordReport => $this->export());
        self::assertSame([], glob($this->root . '/carry-over/*'));
        $export = $this->export(['missing-files']);
        self::assertSame(['contact-attachments/' . $gone], $export->missingFiles());

        $this->rebuild();
        $application = new Application(self::$kernel ?? throw new \LogicException('No kernel.'));
        $import = new CommandTester($application->find('app:records:import'));
        self::assertSame(0, $import->execute(['file' => (string) $export->path]));
        self::assertStringContainsString('so their rows have none: 1', $import->getDisplay());
        self::assertStringContainsString('  contact-attachments/' . $gone, $import->getDisplay());
        self::assertMatchesRegularExpression('/Files\s+contact-attachments\s+1\s+1\b/', $import->getDisplay());
        self::assertSame(['.', '..', $there], scandir($this->root . '/attachments'));
    }

    public function testOnlyACompleteFileHasTheNameOfARecordFile(): void
    {
        $this->empty();
        $seen = [];
        $rows = function () use (&$seen): iterable {
            $seen[] = array_map(static fn (string $path): string => (string) preg_replace('/^records-.*Z-[0-9a-f]{6}/', '', basename($path)), array_filter((array) glob($this->root . '/carry-over/*'), is_string(...)));

            yield ['id' => 'one', 'deleted_at' => '2031-03-01 10:00:00'];
        };
        $path = (string) $this->exporter(new DeclaredRecords(new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time', source: $rows, differs: 'a test')))->export(false)->path;
        self::assertSame([['.bxr.part']], $seen, 'whoever kills the export here leaves a file that looks unfinished');
        self::assertSame([$path], glob($this->root . '/carry-over/*'));
    }

    public function testTheDryRunStopsAtARowThatTheFileCannotHold(): void
    {
        $this->empty();
        $rows = static fn (): iterable => [['id' => str_repeat('a', RecordFileWriter::MAX_MESSAGE), 'deleted_at' => '2031-03-01 10:00:00']];
        $exporter = $this->exporter(new DeclaredRecords(new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time', source: $rows, differs: 'a test')));

        foreach ([true, false] as $dryRun) {
            $this->assertRefused('A row is larger than the record file can hold (32 MiB).', static fn (): RecordReport => $exporter->export($dryRun));
        }
    }

    public function testEveryOtherObstacleStopsAnExport(): void
    {
        $this->empty();
        $campaign = self::sample(self::db(), 'newsletter_campaign', ['status' => 'sending']);
        $this->assertRefused('--accept=newsletter-sending', fn (): RecordReport => $this->export());
        $path = (string) $this->export(['newsletter-sending'])->path;

        self::sample(self::db(), 'mail_content_erasure');
        $this->assertRefused('app:mail:drain-erasures', fn (): RecordReport => $this->export(['newsletter-sending', 'mail-erasure']));
        self::db()->executeStatement('DELETE FROM mail_content_erasure');

        self::sample(self::db(), 'messenger_messages', ['queue_name' => 'default', 'body' => 'O:SomeJob']);
        $this->assertRefused('--accept=queue', fn (): RecordReport => $this->export(['newsletter-sending']));
        // An accepted loss stands in the result once more, with its number.
        $accepted = new CommandTester(new ExportRecordsCommand(self::getContainer()->get(ExportRecords::class)));
        self::assertSame(0, $accepted->execute(['--accept' => ['newsletter-sending', 'queue']]));
        self::assertStringContainsString('Accepted with --accept=queue: 1 jobs wait in the queue and stay behind.', $accepted->getDisplay());
        self::assertStringContainsString('Accepted with --accept=newsletter-sending: A newsletter is being sent.', $accepted->getDisplay());

        $this->rebuild();
        $this->import($path);
        self::assertSame(['status' => 'paused', 'paused_reason' => 'operator'], self::db()->fetchAssociative('SELECT status, paused_reason FROM newsletter_campaign WHERE id = ?', [$campaign['id']]));
    }

    public function testATableOfTheProjectIsNamedUntilItIsDeclared(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        // An application that declares nothing about contact_deletion, like the starter about a table of a build-out.
        $exporter = $this->exporter(new DeclaredRecords(new RecordTable('Bookings', 'insights_daily', 'day metric bucket hits:int', ['day'])));
        $this->assertRefused('  contact_deletion (1)', static fn (): RecordReport => $exporter->export(false));
        $this->assertRefused('--accept=project-tables', static fn (): RecordReport => $exporter->export(false));
        $accepted = new CommandTester(new ExportRecordsCommand($exporter));
        self::assertSame(0, $accepted->execute(['--accept' => [RecordExporter::PROJECT_TABLES]]));
        self::assertStringContainsString("Accepted with --accept=project-tables: Tables of the project are not declared and stay behind, see docs/records-carry-over.md.\n  contact_deletion (1)\n", $accepted->getDisplay());
        self::assertNotNull($this->exporter(new DeclaredRecords($this->deletions()))->export(false)->path);
    }

    public function testAnotherNewsletterKeyIsRefusedAndNamed(): void
    {
        $this->empty();
        self::sample(self::db(), 'newsletter_subscriber');
        $path = (string) $this->export()->path;
        $this->rebuild();
        $container = self::getContainer();
        $tokens = new NewsletterTokens('another-key-of-this-test', 'https://example.org', $container->get(Clock::class), 90);
        $other = new CarriedSubscribers(self::db(), $tokens, $container->get(NewsletterErasureLedger::class), $container->get(ReplayNewsletterErasures::class));
        $this->assertRefused('The host key NEWSLETTER_SECRET (or APP_SECRET when it is empty) differs', fn (): RecordReport => $this->importer($other)->import($path, false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
        $this->import($path);

        // Without the fingerprints nobody can tell whether the keys agree.
        $path = $this->root . '/unmarked.bxr';
        $file = RecordFileWriter::create($path, $container->get(FieldSealer::class), []);
        $file->json(['table' => 'contact_deletion', 'row' => ['id' => 'one', 'deleted_at' => '2031-03-01 10:00:00']]);
        $file->finish(['end' => []]);
        $this->rebuild();
        $this->assertRefused('damaged or incomplete', fn (): RecordReport => $this->import($path));
    }

    public function testARowTooManyIsNoticedBeforeTheCommit(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        $path = (string) $this->exporter(new DeclaredRecords($this->deletions()))->export(false)->path;
        $this->empty();
        $twice = $this->deletions(static function (array $row): array {
            self::sample(self::db(), 'contact_deletion');

            return $row;
        });
        $this->assertRefused('The number of rows in contact_deletion differs', fn (): RecordReport => $this->importer(new DeclaredRecords($twice))->import($path, false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_deletion'));
    }

    public function testAfterALateRefusalOnlyLinesOfTheErasureLogsStayAndTheImportCanBeRepeated(): void
    {
        $this->empty();
        $container = self::getContainer();
        $visits = static fn (?\Closure $adapt = null): RecordTable => new RecordTable('Statistics', 'insights_daily', 'day metric bucket hits:int', ['day'], adapt: $adapt);
        $declared = fn (?\Closure $adapt = null): array => [$container->get(CarriedEnquiries::class), $container->get(CarriedSubscribers::class), new DeclaredRecords($visits($adapt))];
        self::sample(self::db(), 'insights_daily');
        $attachment = (string) self::sample(self::db(), 'contact_attachment')['id'];
        $files = new Filesystem();
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'content');
        $container->get(FilesystemNewsletterErasureLedger::class)->record(Uuid::v7()->toRfc4122(), new \DateTimeImmutable('2031-03-02 10:00:00'));
        $log = $this->root . '/mail/newsletter-erasures.jsonl';
        $lines = (string) file_get_contents($log);
        $path = (string) $this->exporter(...$declared())->export(false)->path;

        // A new host: no file and no log. The import stops at its last check, the count of the rows.
        $this->empty();
        $files->remove([$this->root . '/attachments', $log]);
        $rest = Uuid::v7()->toRfc4122() . '.carry-0123456789abcdef';
        $files->dumpFile($this->root . '/attachments/' . $rest, 'the rest of an interrupted import');
        $late = static function (array $row): array {
            self::sample(self::db(), 'insights_daily');

            return $row;
        };
        $this->assertRefused('The number of rows in insights_daily differs', fn (): RecordReport => $this->importer(...$declared($late))->import($path, false));
        self::assertSame([0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_attachment'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM insights_daily')]);
        self::assertSame(['.', '..', $rest], scandir($this->root . '/attachments'));
        self::assertStringEqualsFile($log, $lines);

        self::assertSame(1, $this->importer(...$declared())->import($path, false)->files['contact-attachments']['written']);
        self::assertSame(['.', '..', $attachment], scandir($this->root . '/attachments'));
        self::assertStringEqualsFile($log, $lines, 'no line twice');
    }

    public function testAColumnThatCameAfterTheFileGetsItsDeclaredValue(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion', ['id' => 'one']);
        $path = (string) $this->exporter(new DeclaredRecords(new RecordTable('Erasure log', 'contact_deletion', 'id')))->export(false, [RecordExporter::PROJECT_COLUMNS])->path;
        $this->empty();
        $this->assertRefused('differ in the columns of contact_deletion: deleted_at', fn (): RecordReport => $this->importer(new DeclaredRecords($this->deletions()))->import($path, false));
        $later = new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time', since: ['deleted_at' => '2031-01-01 00:00:00']);
        $this->importer(new DeclaredRecords($later))->import($path, false);
        self::assertSame([['id' => 'one', 'deleted_at' => '2031-01-01 00:00:00']], $this->rows(['x' => $this->deletions()])['x']);

        // The other way round nothing can be guessed: the file knows more than this release.
        $path = (string) $this->exporter(new DeclaredRecords($this->deletions()))->export(false)->path;
        $this->empty();
        $this->assertRefused('differ in the columns of contact_deletion: deleted_at', fn (): RecordReport => $this->importer(new DeclaredRecords(new RecordTable('Erasure log', 'contact_deletion', 'id')))->import($path, false));
        $this->assertRefused('The record file holds a table this release does not know.', fn (): RecordReport => $this->importer(new DeclaredRecords(new RecordTable('Statistics', 'insights_daily', 'day metric bucket hits:int', ['day'])))->import($path, false));
        $this->assertRefused('The record file cannot be read: ' . $path . '.gone', fn (): RecordReport => $this->import($path . '.gone'));
    }

    public function testAnErrorNamesTableRowAndStateButNoValue(): void
    {
        $this->empty();
        $canary = 'canary-value-0123456789';
        $first = self::sample(self::db(), 'contact_deletion', ['id' => '00000000-0000-7000-8000-000000000001']);
        self::sample(self::db(), 'contact_deletion', ['id' => '00000000-0000-7000-8000-000000000002']);
        $path = (string) $this->exporter(new DeclaredRecords($this->deletions()))->export(false)->path;
        $this->empty();
        // The second row arrives with the id of the first one: a unique violation in the middle of the table.
        $same = $this->deletions(static fn (array $row): array => ['id' => $first['id']] + $row);
        $this->assertRefused('The import stopped at contact_deletion, row 2 (SQLSTATE 23', fn (): RecordReport => $this->importer(new DeclaredRecords($same))->import($path, false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_deletion'));
        $import = end($this->logged);

        $rows = static function () use ($canary): iterable {
            yield ['id' => 'one', 'deleted_at' => '2031-03-01 10:00:00'];

            throw new \RuntimeException($canary);
        };
        $source = new RecordTable('Bookings', 'contact_deletion', 'id deleted_at:time', source: $rows, differs: 'a test');
        $this->assertRefused('The export stopped at contact_deletion, row 2 (RuntimeException)', fn (): RecordReport => $this->exporter(new DeclaredRecords($source))->export(false));
        self::assertCount(1, (array) glob($this->root . '/carry-over/*'), 'the unfinished file is gone');
        $export = end($this->logged);

        self::assertIsArray($import);
        self::assertIsArray($export);
        self::assertSame(['records_import', 'failure', 'contact_deletion, row 2'], [$import['context']['event'], $import['context']['result'], $import['context']['place']]);
        self::assertStringStartsWith('23', (string) $import['context']['sqlState']);
        self::assertSame(['records_export', 'failure', 'contact_deletion, row 2'], [$export['context']['event'], $export['context']['result'], $export['context']['place']]);
        self::assertStringNotContainsString('canary', serialize($this->logged));
    }

    public function testAFileInTheNewStorageIsNeverOverwrittenAndNoLinkIsFollowed(): void
    {
        $this->empty();
        $attachment = Uuid::v7()->toRfc4122();
        $mail = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'contact_attachment', ['id' => $attachment]);
        self::sample(self::db(), 'mail_intent', ['id' => $mail, 'status' => 'accepted', 'snapshot_path' => '2031/03/' . $mail . '.eml']);
        $files = new Filesystem();
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'old content');
        $files->dumpFile($this->root . '/mail/2031/03/' . $mail . '.eml', 'mail');
        $files->dumpFile($this->root . '/mail/2031/03/' . $mail . '.eml.json', '{}');
        $path = (string) $this->export()->path;

        $this->rebuild();
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'something else');
        $this->assertRefused('already in the storage: contact-attachments/' . $attachment, fn (): RecordReport => $this->import($path));
        self::assertStringEqualsFile($this->root . '/attachments/' . $attachment, 'something else');

        $files->remove($this->root . '/attachments');
        $files->mkdir([$this->root . '/elsewhere', $this->root . '/mail/2031']);
        $files->symlink($this->root . '/elsewhere', $this->root . '/mail/2031/03');
        $this->assertRefused('A link lies where a private folder belongs: ' . $this->root . '/mail/2031/03', fn (): RecordReport => $this->import($path));
        self::assertSame(['.', '..'], scandir($this->root . '/elsewhere'));
        self::assertDirectoryDoesNotExist($this->root . '/attachments', 'refused before the first file');

        // A file of the store that stands in the way is found late, so the files before it go again.
        $files->remove($this->root . '/mail/2031');
        $files->dumpFile($this->root . '/mail/2031/03/' . $mail . '.eml', 'another mail');
        $this->assertRefused('already in the storage: mail/2031/03/' . $mail . '.eml', fn (): RecordReport => $this->import($path));
        self::assertSame([], glob($this->root . '/attachments/*'), 'files of the refused import are gone');

        // The volume can survive a rebuild: equal files stay, and the rest of an interrupted import is written again.
        $files->remove($this->root . '/mail/2031');
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'old content');
        $files->dumpFile($this->root . '/mail/2031/03/' . $mail . '.eml.carry-0123456789abcdef', 'ma');
        self::assertSame(['contact-attachments' => 1, 'mail' => 2], array_map(static fn (array $store): int => $store['written'], $this->import($path)->files));
        self::assertSame(['.', '..', $mail . '.eml', $mail . '.eml.json'], scandir($this->root . '/mail/2031/03'));
    }

    public function testALinkedStorageIsRefusedAndTheFolderBehindItStaysUntouched(): void
    {
        $this->empty();
        $attachment = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'contact_attachment', ['id' => $attachment]);
        $files = new Filesystem();
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'content');
        $path = (string) $this->export()->path;
        $outside = $this->root . '/outside';
        $files->dumpFile($outside . '/' . $attachment, 'canary of another place');

        foreach (['/attachments', '/mail'] as $store) {
            $files->rename($this->root . $store, $this->root . $store . '-own');
            $files->symlink($outside, $this->root . $store);
            $before = [scandir($outside), fileperms($outside)];
            $this->empty();
            self::sample(self::db(), 'contact_attachment', ['id' => $attachment]);

            // Accepted or not: behind a link every file would only look missing.
            foreach ([[], ['missing-files']] as $accepted) {
                $this->assertRefused('A link lies where a private folder belongs: ' . $this->root . $store, fn (): RecordReport => $this->export($accepted));
            }
            $this->empty();
            $this->seedTarget();

            foreach ([true, false] as $dryRun) {
                $this->assertRefused('A link lies where a private folder belongs: ' . $this->root . $store, fn (): RecordReport => $this->import($path, $dryRun));
            }
            self::assertSame($before, [scandir($outside), fileperms($outside)], $store);
            self::assertStringEqualsFile($outside . '/' . $attachment, 'canary of another place');
            $files->remove($this->root . $store);
            $files->rename($this->root . $store . '-own', $this->root . $store);
        }
        self::assertCount(1, (array) glob($this->root . '/carry-over/*'), 'a refused export leaves no file');
        $this->rebuild();
        $this->import($path);
        self::assertStringEqualsFile($this->root . '/attachments/' . $attachment, 'content');
    }

    public function testTheRecordFileMayLieBehindALinkAndOnlyTheFileThatWasReadIsDeleted(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        $files = new Filesystem();
        $file = $this->root . '/inbox/records.bxr';
        $files->dumpFile($this->root . '/mail/project.jsonl', "line\n");
        $files->chmod($this->root . '/mail/project.jsonl', 0600);
        $written = (string) $this->exporter($this->projectLog(static fn (): null => null))->export(false)->path;
        // What happens after the reading and before the deletion, and which files are left then.
        $changes = [
            'nothing'                   => [static fn (): null => null, true, []],
            'the link points elsewhere' => [function () use ($files): void {
                $files->remove($this->root . '/share');
                $files->symlink($this->root . '/foreign', $this->root . '/share');
            }, true, []],
            'another file has the name' => [static function () use ($files, $file): void {
                $files->remove($file);
                $files->dumpFile($file, 'canary');
            }, false, ['/inbox/records.bxr']],
            'the folder is a link now' => [function () use ($files): void {
                $files->rename($this->root . '/inbox', $this->root . '/moved');
                $files->symlink($this->root . '/foreign', $this->root . '/inbox');
            }, false, ['/moved/records.bxr']],
            'the file has a second name' => [fn (): bool => link($file, $this->root . '/second.bxr'), false, ['/inbox/records.bxr', '/second.bxr']],
        ];

        foreach ($changes as $case => [$change, $deleted, $left]) {
            $files->remove([$this->root . '/inbox', $this->root . '/share', $this->root . '/moved', $this->root . '/second.bxr']);
            $files->copy($written, $file);
            $files->chmod($file, 0600);
            $files->dumpFile($this->root . '/foreign/records.bxr', 'canary');
            $files->symlink($this->root . '/inbox', $this->root . '/share');
            self::db()->executeStatement('DELETE FROM contact_deletion');
            $import = new CommandTester(new ImportRecordsCommand($this->importer($this->projectLog($change))));
            self::assertSame(0, $import->execute(['file' => $this->root . '/share/records.bxr', '--delete-file' => true]), $case . $import->getDisplay());
            self::assertStringContainsString('Record file: ' . $file . "\n", $import->getDisplay(), $case);
            self::assertSame($deleted, !str_contains($import->getDisplay(), 'The record file was not deleted: ' . $file . "\n"), $case);
            self::assertStringEqualsFile($this->root . '/foreign/records.bxr', 'canary', $case);
            self::assertSame($left, array_values(array_filter(['/inbox/records.bxr', '/moved/records.bxr', '/second.bxr'], fn (string $path): bool => !is_link($this->root . \dirname($path)) && file_exists($this->root . $path))), $case);
        }

        // Without a complete import the file stays, and the output says so.
        $fails = static fn (): never => throw new \RuntimeException('canary');
        $done = static fn (): null => null;

        foreach (['already holds records' => [$done, 1, []], 'Dry run' => [$done, 0, ['--dry-run' => true]], 'app:project:replay' => [$fails, 1, []]] as $message => [$replay, $status, $options]) {
            $import = new CommandTester(new ImportRecordsCommand($this->importer($this->projectLog($replay))));
            self::assertSame($status, $import->execute(['file' => $written, '--delete-file' => true] + $options), $message);
            self::assertStringContainsString($message, $import->getDisplay());
            self::assertStringContainsString('The record file was not deleted: ' . $written . "\n", $import->getDisplay());
            self::assertFileExists($written);
            self::db()->executeStatement('DELETE FROM contact_deletion');
        }

        // Only the way to the file may be a link, not the file.
        $files->symlink($written, $this->root . '/linked.bxr');
        $import = new CommandTester(new ImportRecordsCommand($this->importer($this->projectLog($done))));
        self::assertSame(1, $import->execute(['file' => $this->root . '/linked.bxr']));
        self::assertStringContainsString('A link lies where a private file belongs: ' . $this->root . '/linked.bxr', $import->getDisplay());
    }

    public function testUnfinishedFilesGoOnlyAfterACompleteImportAndNeverTheRecordFile(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        $written = (string) $this->export()->path;
        // The operator put the record file into the store, under the name of an unfinished file.
        $file = $this->root . '/attachments/' . Uuid::v7()->toRfc4122() . '.carry-0123456789abcdef';
        $rest = $this->root . '/attachments/' . Uuid::v7()->toRfc4122() . '.carry-fedcba9876543210';
        $files = new Filesystem();
        $damaged = $this->root . '/damaged.bxr';
        $this->rebuild();
        $files->dumpFile($rest, 'the rest of an interrupted import');
        $files->dumpFile($damaged, substr((string) file_get_contents($written), 0, -20));

        foreach ([$damaged, $written] as $path) {
            // The first one is refused at its end, the second one is only tried.
            try {
                $this->import($path, dryRun: $path === $written);
            } catch (RecordsRefused $refused) {
                self::assertSame('The record file is damaged or incomplete.', $refused->getMessage());
            }
            self::assertFileExists($rest);
        }
        $files->copy($written, $file);
        $files->chmod($file, 0600);
        self::assertSame(1, $this->import($file)->tables['contact_deletion']['written']);
        self::assertFileEquals($written, $file);
        self::assertFileDoesNotExist($rest);
    }

    public function testAnImportNeverWritesThroughASecondNameOfAForeignFile(): void
    {
        $this->empty();
        $attachment = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'contact_attachment', ['id' => $attachment]);
        $files = new Filesystem();
        $files->dumpFile($this->root . '/attachments/' . $attachment, 'content');
        $log = $this->root . '/mail/newsletter-erasures.jsonl';
        $files->dumpFile($log, "line\n");
        $files->chmod($log, 0600);
        $path = (string) $this->export()->path;
        $this->rebuild();
        $foreign = $this->root . '/foreign';
        $files->dumpFile($foreign, '');
        $files->mkdir($this->root . '/attachments');

        // The rest of an interrupted import has the name of a file of this store. Another name is not ours and stays.
        link($foreign, $this->root . '/attachments/' . $attachment . '.carry');
        link($foreign, $this->root . '/attachments/' . $attachment . '.carry-0123456789abcdef');
        $this->assertRefused('has a second name (a hard link): ' . $this->root . '/attachments/' . $attachment . '.carry-0123456789abcdef', fn (): RecordReport => $this->import($path));
        unlink($this->root . '/attachments/' . $attachment . '.carry-0123456789abcdef');
        unlink($log);
        link($foreign, $log);
        $this->assertRefused('has a second name (a hard link): ' . $log, fn (): RecordReport => $this->import($path));
        self::assertStringEqualsFile($foreign, '');
        unlink($log);
        self::assertSame(1, $this->import($path)->files['contact-attachments']['written']);
        self::assertStringEqualsFile($foreign, '', 'neither emptied nor filled');
        self::assertSame(['.', '..', $attachment, $attachment . '.carry'], scandir($this->root . '/attachments'), 'an unknown name stays');
    }

    public function testNoLinkStandsInForALogTheFolderOrTheRecordFile(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        $files = new Filesystem();
        $path = (string) $this->export()->path;
        $links = ['account-erasures.jsonl' => $this->root . '/nowhere', 'newsletter-erasures.jsonl' => $this->root . '/elsewhere.jsonl'];
        $files->dumpFile($links['newsletter-erasures.jsonl'], '');

        // One link leads nowhere, so the log would look as if nobody had ever been erased. The record file holds no log at all.
        foreach ($links as $log => $target) {
            $files->symlink($target, $this->root . '/mail/' . $log);
            $this->empty();
            $this->assertRefused('A link lies where a private file belongs: ' . $this->root . '/mail/' . $log, fn (): RecordReport => $this->export());
            $this->rebuild();
            $this->assertRefused('A link lies where a private file belongs: ' . $this->root . '/mail/' . $log, fn (): RecordReport => $this->import($path));
            $files->remove($this->root . '/mail/' . $log);
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_deletion'));

        $files->symlink($path, $this->root . '/linked.bxr');
        $this->assertRefused('A link lies where a private file belongs: ' . $this->root . '/linked.bxr', fn (): RecordReport => $this->import($this->root . '/linked.bxr'));

        $files->rename($this->root . '/carry-over', $this->root . '/moved');
        $files->symlink($this->root . '/moved', $this->root . '/carry-over');
        $this->assertRefused('A link lies where a private folder belongs: ' . $this->root . '/carry-over', fn (): RecordReport => $this->export());
        $files->remove($this->root . '/carry-over');
        mkdir($this->root . '/carry-over', 0755);
        $this->assertRefused('open to others: ' . $this->root . '/carry-over. Set its mode to 700.', fn (): RecordReport => $this->export());
        self::assertSame([], glob($this->root . '/carry-over/*'));
        self::assertCount(1, (array) glob($this->root . '/moved/*'));
    }

    public function testExportAndImportHoldTheLeaseOfTheMailStorageAndRespectIt(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        new Filesystem()->mkdir($this->root . '/mail');
        $free = [];
        $probe = function () use (&$free): void {
            $lock = fopen($this->root . '/mail/.snapshot.lock', 'c');
            self::assertIsResource($lock);
            $free[] = flock($lock, \LOCK_EX|\LOCK_NB);
            fclose($lock);
        };
        $source = static function () use ($probe): iterable {
            $probe();

            yield ['id' => 'one', 'deleted_at' => '2031-03-01 10:00:00'];
        };
        $adapt = static function (array $row) use ($probe): array {
            $probe();

            return $row;
        };
        $path = (string) $this->exporter(new DeclaredRecords(new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time', source: $source, differs: 'a test')))->export(false)->path;
        $this->empty();
        $this->importer(new DeclaredRecords($this->deletions($adapt)))->import($path, false);
        $probe();
        self::assertSame([false, false, true], $free, 'a backup waits for both, and both give the storage back');

        // The other way round: while a backup runs nothing is read or written.
        $lock = fopen($this->root . '/mail/.snapshot.lock', 'c');
        self::assertIsResource($lock);
        self::assertTrue(flock($lock, \LOCK_EX));

        try {
            new SnapshotLease($this->root . '/mail', 0)->within(static fn (): bool => true);
            self::fail('The storage was not free.');
        } catch (RecordsRefused $refused) {
            self::assertStringContainsString('A backup or a worker holds the mail storage', $refused->getMessage());
        }
    }

    public function testAnErasureLogThatCannotBeReplayedIsNamedWithItsCommandAndTheRecordsStay(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        $log = $this->root . '/mail/newsletter-erasures.jsonl';
        new Filesystem()->dumpFile($log, "no line of a log\n");
        chmod($log, 0600);
        $path = (string) $this->export()->path;
        $this->rebuild();
        $import = new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find('app:records:import'));
        self::assertSame(1, $import->execute(['file' => $path]));
        self::assertContains('php bin/console app:newsletter:replay-erasures ' . $log, explode("\n", $import->getDisplay()), 'on one line, so that it can be copied');
        self::assertStringNotContainsString('Records imported.', $import->getDisplay());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_deletion'), 'the records are complete');
        $last = end($this->logged);
        self::assertIsArray($last);
        self::assertSame('replay_failed', $last['context']['result']);
    }

    public function testAPathThatNamesAPersonIsCountedWithoutThatPerson(): void
    {
        $this->empty();
        $counted = [['page', '/en/profile/name%40example.org', 3], ['page', '/en/profile/name%2540example.org', 4], ['page', '/en/profile/:token', 5], ['page', '/en/profile', 6], ['notfound', '/name%40example.org', 2]];

        foreach ($counted as [$metric, $path, $hits]) {
            self::sample(self::db(), 'insights_daily', ['day' => '2031-03-01', 'metric' => $metric, 'bucket' => $path, 'hits' => $hits]);
        }
        $file = (string) $this->export()->path;
        $this->rebuild();
        $this->import($file);
        self::assertEquals(['/:token' => 2, '/en/profile' => 6, '/en/profile/:token' => 12], self::db()->fetchAllKeyValue('SELECT bucket, hits FROM insights_daily ORDER BY bucket'));
    }

    public function testTwoAddressesThatTheDatabaseTakesForOneAreRefusedByName(): void
    {
        foreach (['newsletter_subscriber', 'customer_person', 'app_user'] as $table) {
            self::assertSame('email', $this->tables()[$table]->single, $table);
        }
        $this->empty();

        foreach (['one', 'two'] as $id) {
            self::sample(self::db(), 'newsletter_subscriber', ['id' => $id, 'email' => $id . '@example.org', 'restoration_status' => null]);
        }
        $columns = implode(' ', array_map(static fn (string $name, string $type): string => $name . ':' . ('email' === $name ? RecordTable::SINGLE : $type), array_keys($this->tables()['newsletter_subscriber']->columns), $this->tables()['newsletter_subscriber']->columns));
        $with = static fn (?\Closure $adapt): DeclaredRecords => new DeclaredRecords(new RecordTable('Newsletter', 'newsletter_subscriber', $columns, adapt: $adapt));
        $path = (string) $this->exporter($with(null))->export(false)->path;
        $message = 'Two rows of newsletter_subscriber have the same email for the database of this installation, apart from case or accents: one and two. Change or remove one of them on the old site and export again.';
        $this->empty();
        $this->assertRefused($message, fn (): RecordReport => $this->importer($with(static fn (array $row): array => ['email' => 'canary@example.org'] + $row))->import($path, true));

        // Only MariaDB compares without accents and case; the others keep the two persons apart.
        $import = fn (): RecordReport => $this->importer($with(static fn (array $row): array => ['email' => 'one' === $row['id'] ? "m\u{fc}ller@example.org" : 'Muller@example.org'] + $row))->import($path, false);

        if (self::db()->getDatabasePlatform() instanceof AbstractMySQLPlatform) {
            $this->assertRefused($message, $import);
        } else {
            self::assertSame(2, $import()->tables['newsletter_subscriber']['written']);
        }
    }

    public function testWhatStaysBehindOfCustomersIsCountedAndNamed(): void
    {
        $this->empty();
        // The clock of a real site has fractions of a second, and a time in the file has none.
        $container = self::getContainer();
        $customers = new CarriedCustomers(self::db(), new FixedClock('2031-03-04 10:00:00.654321'), $container->get(CustomerRegistrationMode::class), $container->get(People::class), $container->get(PersonMentions::class));
        $exporter = $this->exporter($customers, $container->get(CarriedStaff::class));
        self::staff('blocked@example.org', 'trash', [Profile::Customer]);
        self::staff('active@example.org', 'active', [Profile::Customer]);
        self::staff('hidden@example.org', 'active', [Profile::Customer]);
        ['customer' => $hidden, 'person' => $trashed] = self::customerSample('hidden@example.org', 'trash');
        $staff = self::staff('staff@example.org', 'active', [Profile::Admin]);
        self::sample(self::db(), 'legacy_customer', ['user_id' => $staff, 'default_id' => null]);
        self::sample(self::db(), 'legacy_customer_address', ['user_id' => $staff, 'postal' => '{"name":"Kim"}']);
        self::sample(self::db(), 'reset_mail_record', ['user_id' => $trashed, 'entry' => 'account']);
        $report = $exporter->export(false);
        self::assertContains(['table' => 'legacy_customer_address', 'count' => 1, 'reason' => 'addresses of an account that is no customer, or of such a sign-up'], $report->left);
        self::assertContains(['table' => 'reset_mail_record', 'count' => 1, 'reason' => 'links between a password mail and the account of a customer; the mail itself comes along'], $report->left);
        self::assertStringStartsWith('Customers who need a new password: 1.', $report->hints[0], 'only who arrives active can register again');
        $this->rebuild();
        $notes = $this->importer($customers, $container->get(CarriedStaff::class))->import((string) $report->path, false)->notes;
        self::assertSame([$hidden], $notes[CarriedCustomers::TRASHED]['items'] ?? null);
        self::assertSame(['2031-03-04 10:00:00'], self::db()->fetchFirstColumn("SELECT c.trashed_at FROM customer c JOIN customer_person p ON p.customer_id = c.id WHERE p.email = 'blocked@example.org'"));
    }

    public function testFilteredTablesShowTheirRowsInTheDatabaseAndInTheFile(): void
    {
        $this->empty();
        $claimed = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'contact_attachment', ['id' => $claimed]);
        self::sample(self::db(), 'contact_attachment', ['contact_id' => null]);
        new Filesystem()->dumpFile($this->root . '/attachments/' . $claimed, 'content');
        self::staff('kim@example.org', profiles: [Profile::Customer]);
        $filtered = array_column($this->export()->filtered, null, 'table');

        self::assertSame(['database' => 2, 'file' => 1], array_intersect_key($filtered['contact_attachment'], ['database' => 0, 'file' => 0]));
        self::assertSame(['database' => 1, 'file' => 0], array_intersect_key($filtered['app_user'], ['database' => 0, 'file' => 0]));
        self::assertSame(['database' => 0, 'file' => 1], array_intersect_key($filtered['customer'], ['database' => 0, 'file' => 0]));
        self::assertSame(['database' => 0, 'file' => 1], array_intersect_key($filtered['customer_person'], ['database' => 0, 'file' => 0]));
    }

    /** A declaration of the project with an erasure log; its replay runs after the import and before the record file is deleted. */
    private function projectLog(\Closure $replay): CarriedRecords
    {
        return new readonly class($this->deletions(), $this->root . '/mail/project.jsonl', $replay) implements CarriedRecords, ErasureLog {
            public function __construct(private RecordTable $table, private string $path, private \Closure $replay)
            {
            }

            public function tables(): array
            {
                return [$this->table];
            }

            public function logName(): string
            {
                return 'project.jsonl';
            }

            public function logPath(): string
            {
                return $this->path;
            }

            public function replayCommand(): string
            {
                return 'app:project:replay';
            }

            public function replay(): int
            {
                ($this->replay)();

                return 0;
            }
        };
    }

    /** @param (\Closure(array<string, bool|int|string|null>, RecordReferences): (array<string, bool|int|string|null>|null))|null $adapt */
    private function deletions(?\Closure $adapt = null): RecordTable
    {
        return new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time', adapt: $adapt);
    }
}
