<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\FixturesCommand;
use App\Core\Fixtures\FixtureStatistics;
use App\Core\Fixtures\SetDemo;
use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\CarriedTables;
use App\Core\Shared\Infrastructure\Records\LeftBehind;
use App\Core\Shared\Infrastructure\Records\SeededRows;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\CarryOver;
use App\Tests\Support\DeclaredRecords;
use App\Tests\Support\RecordingDemoBackup;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** An import replaces what a fresh installation wrote by itself, and never a record of an operator (#2600). One case for every table with `replaces`. */
#[Group('critical')]
final class RecordsCarryOverTargetTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    private const string CANARY = 'canary-operator';

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** @return iterable<string, array{string, (\Closure(): mixed)|null, \Closure(): mixed}> the table, what the seed or a content set adds to it, what an operator does */
    public static function targets(): iterable
    {
        $none = null;

        yield 'settings: another name of the site' => ['settings', static fn (): int|string => self::db()->update('settings', ['home_page_id' => 'from-the-set'], ['id' => 1]), static fn (): int|string => self::db()->update('settings', ['site_name' => self::CANARY], ['id' => 1])];

        yield 'operators: another company' => ['operators', static fn () => self::getContainer()->get(OperatorSeeder::class)->seed(), static fn (): int|string => self::db()->update('operators', ['legal_name' => self::CANARY], ['id' => 1])];

        yield 'module_state: a module that was switched' => ['module_state', static fn (): array => self::sample(self::db(), 'module_state', ['module_id' => 'contact']), static fn (): int|string => self::db()->update('module_state', ['updated_at' => '2031-03-03 10:00:00'], ['module_id' => 'contact'])];

        yield 'module_settings: a changed setting' => ['module_settings', $none, static fn (): int|string => self::db()->update('module_settings', ['setting_value' => '"' . self::CANARY . '"'], ['module' => 'contact', 'setting_key' => 'retentionDays'])];

        yield 'mail_account: the account of the environment, changed' => ['mail_account', static fn (): array => self::sample(self::db(), 'mail_account', ['label' => 'Development mail sink']), static fn (): int|string => self::db()->update('mail_account', ['smtp_host' => self::CANARY])];

        yield 'mail_account: an account where the installation has none' => ['mail_account', $none, static fn (): array => self::sample(self::db(), 'mail_account', ['smtp_host' => self::CANARY])];

        yield 'newsletter_list: a second list' => ['newsletter_list', $none, static fn (): array => self::sample(self::db(), 'newsletter_list', ['list_key' => self::CANARY])];

        yield 'mail_newsletter_hold: delivery on hold' => ['mail_newsletter_hold', $none, static fn (): array => self::sample(self::db(), 'mail_newsletter_hold')];

        yield 'insights_daily: a visit' => ['insights_daily', $none, static fn (): array => self::sample(self::db(), 'insights_daily', ['day' => '2031-03-03', 'metric' => 'page', 'bucket' => '/en/' . self::CANARY])];

        yield 'insights_daily: visits that a content set invented' => ['insights_daily', $none, static fn () => self::getContainer()->get(FreshInstallation::class)->write(static fn (): array => self::sample(self::db(), 'insights_daily', ['bucket' => self::CANARY]))];
    }

    /**
     * @param (\Closure(): mixed)|null $fresh
     * @param \Closure(): mixed        $operator
     */
    #[DataProvider('targets')]
    public function testARowOfAnOperatorStopsTheImportAndStaysAsItIs(string $table, ?\Closure $fresh, \Closure $operator): void
    {
        $path = $this->oldSite();
        $this->rebuild();

        if ($fresh instanceof \Closure) {
            $this->seeded($fresh);
        }
        // What the installation wrote itself is no reason to refuse. A dry run does the whole work.
        self::assertSame(1, $this->import($path, dryRun: true)->tables[$table]['written']);

        $operator();
        $before = TableSnapshot::table(self::db(), $table);

        foreach ([true, false] as $dryRun) {
            $this->assertRefused('This installation already holds records: ' . $table . ' (1). Nothing was changed.', function () use ($path, $dryRun): RecordReport {
                try {
                    return $this->import($path, $dryRun);
                } catch (\Throwable $error) {
                    self::assertStringNotContainsString(self::CANARY, $error->getMessage());

                    throw $error;
                }
            });
        }
        self::assertSame($before, TableSnapshot::table(self::db(), $table), 'the original is unchanged');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'));
    }

    public function testEveryTableWhoseRowsCanBeReplacedHasACase(): void
    {
        $replacing = array_keys(array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper && [] !== $table->replaces));
        self::assertSame([], array_values(array_diff($replacing, array_column(iterator_to_array(self::targets()), 0))), 'Add a case for the table: what does a fresh installation write into it, and what is a record?');
    }

    public function testRowsInATableThatNobodyDeclaredStopTheImportUnlessTheInstallationWroteThem(): void
    {
        $this->empty();
        self::sample(self::db(), 'insights_daily');
        // Of an application that declares nothing about contact_deletion, like the starter about a table of a build-out.
        $declared = new DeclaredRecords(new RecordTable('Bookings', 'insights_daily', 'day metric bucket hits:int', ['day']));
        $path = (string) $this->exporter($declared)->export(false)->path;
        $this->empty();
        $fresh = new SeededRows(self::db(), new CarriedTables([$declared]), self::getContainer()->get(LeftBehind::class));
        $fresh->write(static fn (): array => self::sample(self::db(), 'contact_deletion'));
        self::assertSame(1, $this->importer($declared)->import($path, dryRun: true)->tables['insights_daily']['written'], 'what the project seeds is no record');

        self::sample(self::db(), 'contact_deletion', ['id' => $id = Uuid::v7()->toRfc4122()]);
        $fresh->write(static fn (): int|string => self::db()->update('contact_deletion', ['deleted_at' => '2031-03-03 10:00:00'], ['id' => $id]));
        $before = self::db()->fetchAllAssociative('SELECT * FROM contact_deletion ORDER BY id');

        foreach ([true, false] as $dryRun) {
            $this->assertRefused('This installation already holds records: contact_deletion (1). Nothing was changed.', fn (): RecordReport => $this->importer($declared)->import($path, $dryRun));
        }
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM contact_deletion ORDER BY id'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM insights_daily'));
    }

    public function testARowOfTheFileNeverGivesWayToAnotherRowOfTheFile(): void
    {
        $this->empty();
        // MariaDB takes "News" and "news" for one key, the other engines do not. Two equal keys show the same on each of them.
        $list = static fn (string $id): array => ['id' => $id, 'list_key' => 'news', 'names' => '{}', 'is_public' => true, 'created_at' => '2031-03-01 10:00:00'];
        $declared = new DeclaredRecords(new RecordTable('Newsletter', 'newsletter_list', 'id list_key names:json is_public:bool created_at:time', replaces: [['id'], ['list_key']], source: static fn (): array => [$list('one'), $list('two')], differs: 'a test'));
        $path = (string) $this->exporter($declared)->export(false)->path;
        $this->assertRefused('Two rows of newsletter_list are the same for the database of this installation, apart from case or accents: one and two.', fn (): RecordReport => $this->importer($declared)->import($path, false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list'));
    }

    public function testImportAddsNewsletterLinkCountsToTheCleanRoute(): void
    {
        $this->empty();
        $route = '/en/newsletter/unsubscribe';

        foreach (['', '/:token', '/' . str_repeat('ab', 16) . '.' . str_repeat('cd', 16)] as $index => $suffix) {
            self::db()->insert('insights_daily', ['day' => '2031-03-03', 'metric' => 'notfound', 'bucket' => $route . $suffix, 'hits' => $index + 1], ['hits' => \Doctrine\DBAL\ParameterType::INTEGER]);
        }

        $path = (string) $this->export()->path;
        $this->rebuild();
        $this->import($path);
        self::assertSame([$route => 6], array_map(intval(...), self::db()->fetchAllKeyValue('SELECT bucket, hits FROM insights_daily')));
    }

    public function testAListThatTheLiveSiteDoesNotHaveGoesOrIsNamed(): void
    {
        $this->empty();
        $path = (string) $this->export()->path;
        $this->rebuild();
        $this->seeded(static fn (): array => self::sample(self::db(), 'newsletter_list', ['id' => 'of-the-set', 'list_key' => 'events']));
        self::assertSame(['events', 'newsletter'], self::db()->fetchFirstColumn('SELECT list_key FROM newsletter_list ORDER BY list_key'));

        foreach ([true, false] as $dryRun) {
            $notes = $this->import($path, $dryRun)->notes;
            self::assertSame(['newsletter_list ' . DefaultNewsletterListSeeder::LIST_ID . ' newsletter'], $notes['Rows of the seed that the live site does not have; they are gone']['items'] ?? null);
            $stay = $notes['Rows of the seed or the content set that the live site does not have; they stay']['items'] ?? [];
            self::assertContains('newsletter_list of-the-set events', $stay);
            self::assertContains('settings 1', $stay);
        }
        self::assertSame(['events'], self::db()->fetchFirstColumn('SELECT list_key FROM newsletter_list'), 'the operator had deleted the default list on purpose');
        $this->seedTarget();
        self::assertSame(['events'], self::db()->fetchFirstColumn('SELECT list_key FROM newsletter_list'), 'and the next seed does not bring it back');
    }

    public function testNeitherAContentSetNorASecondSeedTurnsARecordOfAnOperatorIntoItsOwn(): void
    {
        $this->rebuild();
        self::db()->update('settings', ['site_name' => self::CANARY], ['id' => 1]);
        $this->seeded(static fn (): int|string => self::db()->update('settings', ['home_page_id' => 'from-the-set'], ['id' => 1]));
        self::assertSame(1, $this->foreign('settings'), 'the set wrote into a row that an operator had changed');

        $this->rebuild();

        try {
            $this->seeded(static function (): never {
                self::db()->update('settings', ['home_page_id' => 'from-the-set'], ['id' => 1]);

                throw new \RuntimeException('interrupted');
            });
        } catch (\RuntimeException $error) {
            self::assertSame('interrupted', $error->getMessage());
        }
        self::assertSame(['from-the-set'], self::db()->fetchFirstColumn('SELECT home_page_id FROM settings'));
        self::assertSame(0, $this->foreign('settings'), 'what an interrupted content set wrote is no record either');
    }

    public function testAfterTheSeedAndAContentSetOfTheProjectTheImportGoesThrough(): void
    {
        $path = $this->oldSite();
        $this->rebuild();
        $this->empty();
        self::assertSame(0, new CommandTester(new Application(self::$kernel ?? throw new \LogicException('No kernel.'))->find('app:seed'))->execute([]));
        $this->assertNothingForeign('app:seed');
        $output = new BufferedOutput();
        self::assertSame(0, $this->contentSets()(new ArrayInput([]), $output, 'live', true), $output->fetch());
        self::assertSame(['Example Works GmbH', 1], [self::db()->fetchOne('SELECT legal_name FROM operators'), (int) self::db()->fetchOne('SELECT cookie_notice_enabled FROM settings')], 'the set wrote its operator and its settings');
        $this->assertNothingForeign('app:fixtures');
        $this->import($path);
        self::assertNotSame('Example Works GmbH', self::db()->fetchOne('SELECT legal_name FROM operators'), 'the record of the old site is in its place');
    }

    public function testProjectListsSurviveImportWithoutSampleActivity(): void
    {
        $path = $this->oldSite();
        $this->rebuild();
        $command = $this->contentSets();
        $lists = [['id' => 'events', 'names' => array_fill_keys(Settings::LOCALES, 'Events'), 'public' => true]];
        $files = new Filesystem();
        $files->dumpFile($this->root . '/sets/live/lists.json', json_encode(['lists' => $lists], \JSON_THROW_ON_ERROR));
        $sample = [['id' => 'sample', 'names' => array_fill_keys(Settings::LOCALES, 'Sample'), 'public' => false]];
        $files->dumpFile($this->root . '/sets/live/activity.json', json_encode(['lists' => $sample], \JSON_THROW_ON_ERROR));
        $output = new BufferedOutput();
        self::assertSame(0, $command(new ArrayInput([]), $output, 'live', true, noActivity: true), $output->fetch());
        $this->assertNothingForeign('app:fixtures --no-activity');
        self::assertSame(['events'], self::db()->fetchFirstColumn('SELECT list_key FROM newsletter_list'));
        $id = self::db()->fetchOne("SELECT id FROM newsletter_list WHERE list_key = 'events'");
        self::assertIsString($id);

        foreach ([true, false] as $dryRun) {
            $notes = $this->import($path, $dryRun)->notes;
            self::assertContains('newsletter_list ' . $id . ' events', $notes['Rows of the seed or the content set that the live site does not have; they stay']['items'] ?? []);
            self::assertSame($id, self::db()->fetchOne("SELECT id FROM newsletter_list WHERE list_key = 'events'"));
        }
    }

    private function assertNothingForeign(string $command): void
    {
        foreach ($this->tables() as $table) {
            self::assertSame(0, $table->givesWay() ? $this->foreign($table->name) : 0, $command . ' leaves unknown rows in ' . $table->name);
        }
    }

    /** The command for content sets with one set of a project, as a build-out has it below fixtures/project. */
    private function contentSets(): FixturesCommand
    {
        $person = ['name' => 'Kim Example', 'email' => 'kim@example.org'];
        $operator = ['legalName' => 'Example Works GmbH', 'legalForm' => 'gmbh', 'offering' => 'company', 'owner' => $person, 'representatives' => [['name' => 'Kim Example']], 'contactPerson' => ['sameAs' => 'owner'], 'street' => 'Main Street', 'houseNumber' => '1', 'postalCode' => '41542', 'city' => 'Dormagen', 'countryCode' => 'DE', 'publicEmail' => 'hello@example.org', 'publicPhone' => '+49 221 4710000', 'contactRecipients' => ['contact@example.org'], 'systemRecipients' => ['system@example.org'], 'fromAddress' => 'from@example.org', 'bounceAddress' => 'bounce@example.org', 'publicReplyAddress' => 'reply@example.org', 'hostingProvider' => 'Example Hosting', 'hostingCountry' => 'DE', 'registerCourt' => 'Amtsgericht Neuss', 'registerNumber' => 'HRB 1'];
        $files = new Filesystem();
        $files->dumpFile($this->root . '/sets/live/set.json', json_encode(['name' => 'live', 'receipt' => 'project-live-v1', 'contents' => [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0]], 'header' => [['id' => 'example', 'type' => 'page', 'content' => 'example']], 'footer' => [], 'home' => null, 'hideSeeded' => [], 'operator' => $operator, 'settings' => ['cookieNoticeEnabled' => true]], \JSON_THROW_ON_ERROR));

        foreach (Settings::LOCALES as $locale) {
            $files->dumpFile($this->root . '/sets/live/content/example.' . $locale . '.md', "---\n{\"title\":\"Example\",\"slug\":\"example\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nExample text");
        }
        $container = self::getContainer();
        $sets = $container->get(SetDemo::class);
        $folder = $this->root . '/sets';
        $sets = \Closure::bind(static fn (): SetDemo => clone ($sets, ['projectDirectory' => $folder]), null, SetDemo::class)();

        return new FixturesCommand($container->get(BlogDemo::class), $container->get(FixtureSafety::class), new RecordingDemoBackup(), $sets, $container->get(SeedSinkMailAccount::class), $container->get(FixtureStatistics::class), $container->get(FreshInstallation::class));
    }

    /** One row in every table with `replaces`, and one enquiry. */
    private function oldSite(): string
    {
        $this->empty();
        $special = ['settings' => ['id' => 1, 'default_share_image' => null, 'blog_view' => 'grid'], 'operators' => ['id' => 1], 'module_state' => ['module_id' => 'contact'], 'module_settings' => ['module' => 'contact']];

        foreach (array_unique(array_column(iterator_to_array(self::targets()), 0)) as $table) {
            \assert('' !== $table);
            self::sample(self::db(), $table, $special[$table] ?? []);
        }
        self::sample(self::db(), 'contact_request');

        return (string) $this->export()->path;
    }

    private function foreign(string $table): int
    {
        return self::getContainer()->get(SeededRows::class)->foreign($this->tables()[$table] ?? throw new \LogicException($table));
    }
}
