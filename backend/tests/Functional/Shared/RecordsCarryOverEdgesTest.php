<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Persistence\CarriedEnquiries;
use App\Core\Content\Infrastructure\Persistence\CarriedAddresses;
use App\Core\Mail\Infrastructure\Persistence\CarriedMail;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\RecordExporter;
use App\Core\Shared\Presentation\Console\ImportRecordsCommand;
use App\Tests\Support\CarryOver;
use App\Tests\Support\DeclaredRecords;
use App\Tests\Support\ProjectSchema;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;

/**
 * Two questions, each answered as one table (#2600): what counts as empty in the new installation, and what does the clean-up of an
 * import touch? A new kind of table, origin of a row or file name belongs into the table here.
 */
#[Group('critical')]
final class RecordsCarryOverEdgesTest extends ApiTestCase
{
    use CarryOver;
    use ProjectSchema;
    use StaffAccounts;

    private const string ID = '0190a5d8-0000-7000-8000-00000000000';

    /**
     * How a row can come into the new installation before the import, step by step: what the installation writes itself (`app:seed`, a
     * content set) or somebody else, and the number of the row, or that row 1 is changed. A worker or a visitor writes like an operator.
     */
    private const array ORIGINS = [
        'nothing'                                  => [['installation', null]],
        'app:seed'                                 => [['installation', 1]],
        'content set'                              => [['installation', null], ['installation', 1]],
        'migration of the project'                 => [['somebody', 1], ['installation', null], ['installation', null]],
        'operator, worker or visitor'              => [['installation', null], ['somebody', 1]],
        'operator beside a seeded row'             => [['installation', 1], ['somebody', 2]],
        'operator changed a seeded row'            => [['installation', 1], ['somebody', 'change']],
        'content set changed a row of an operator' => [['installation', null], ['somebody', 1], ['installation', 'change']],
    ];

    /** Rows that the refusal counts, by origin; 0: the import goes on. */
    private const array DECLARED = [0, 1, 1, 1, 1, 2, 1, 1];
    private const array GIVES_WAY = [0, 0, 0, 1, 1, 1, 1, 1];
    private const array NO_RECORD = [0, 0, 0, 0, 0, 0, 0, 0];

    /** @var array<string, array{list<int>, bool}> by table: what the refusal counts, and whether the export names it as a table that nobody declared */
    private const array TABLES = [
        // Our own tables.
        'contact_deletion' => [self::DECLARED, false],
        'insights_daily'   => [self::DECLARED, false],
        'newsletter_list'  => [self::GIVES_WAY, false],
        'module_settings'  => [self::GIVES_WAY, false],
        'media_folder'     => [self::NO_RECORD, false],
        'lock_keys'        => [self::NO_RECORD, false],
        // Tables of a project that nobody declared.
        'project_booking' => [self::GIVES_WAY, true],
        'project_visit'   => [self::GIVES_WAY, true],
        'project_seat'    => [self::GIVES_WAY, true],
        'address'         => [self::GIVES_WAY, true],
        'customer_link'   => [self::GIVES_WAY, true],
        'order'           => [self::GIVES_WAY, true],
        'ProjectBooking'  => [self::GIVES_WAY, true],
        // Only PostgreSQL has a second schema.
        'project.booking'  => [self::GIVES_WAY, true],
        'project.customer' => [self::GIVES_WAY, true],
    ];

    private const string VIEW = 'project_view';

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** The tables of the project, on a connection of their own: MariaDB ends a transaction with every CREATE TABLE. */
    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();
        $db = self::outside();
        self::dropTables($db);

        if ('postgresql' === self::engine($db)) {
            $db->executeStatement('CREATE SCHEMA project');
        }
        $text = ' VARCHAR(36) NOT NULL';

        foreach (self::projectTables($db) as $table) {
            $db->executeStatement('CREATE TABLE ' . self::quoted($db, $table) . match ($table) {
                // Without a primary key, and with a column that PostgreSQL hands out as a stream.
                'project_visit'  => ' (name' . $text . ', photo ' . $db->getDatabasePlatform()->getBlobTypeDeclarationSQL([]) . ')',
                'project_seat'   => ' (id' . $text . ', place INT NOT NULL, name' . $text . ', PRIMARY KEY (id, place))',
                'ProjectBooking' => ' (' . $db->quoteSingleIdentifier('Id') . $text . ', name' . $text . ', PRIMARY KEY (' . $db->quoteSingleIdentifier('Id') . '))',
                default          => ' (id' . $text . ', name' . $text . ', PRIMARY KEY (id))',
            });
        }
        $db->executeStatement('CREATE VIEW ' . self::VIEW . ' AS SELECT id, name FROM project_booking');
        $db->close();
    }

    public static function tearDownAfterClass(): void
    {
        $db = self::outside();
        self::dropTables($db);
        $db->close();
        parent::tearDownAfterClass();
    }

    public function testWhatCountsAsEmpty(): void
    {
        $this->clear();
        $path = (string) $this->export()->path;
        $wrong = [];

        foreach (self::TABLES as $table => [$expected, $undeclared]) {
            if (str_contains($table, '.') && !\in_array($table, self::projectTables(self::db()), true)) {
                continue;
            }

            foreach (array_keys(self::ORIGINS) as $number => $origin) {
                $this->clear();
                $this->write($table, self::ORIGINS[$origin]);
                $before = $this->content($table);
                $refusal = 0 === $expected[$number] ? null : 'This installation already holds records: ' . $table . ' (' . $expected[$number] . '). Nothing was changed. Import only into a freshly rebuilt installation without accounts.';

                // A refusal is the same for both. What goes through is only tried, so that the next case begins with an empty table.
                foreach (null === $refusal ? [true] : [true, false] as $dryRun) {
                    $said = null;

                    try {
                        $this->import($path, $dryRun);
                    } catch (RecordsRefused $refused) {
                        $said = $refused->getMessage();
                    }

                    if ($said !== $refusal) {
                        $wrong[] = $table . ', ' . $origin . ': ' . ($said ?? 'went on');
                    }
                }
                $named = array_merge(...array_map(static fn (RecordObstacle $obstacle): array => RecordExporter::PROJECT_TABLES === $obstacle->code ? $obstacle->items : [], $this->exporter()->obstacles()));

                if ($named !== ($undeclared && [] !== $before ? [$table . ' (' . \count($before) . ')'] : [])) {
                    $wrong[] = $table . ', ' . $origin . ': the export names ' . implode(', ', $named);
                }
                self::assertSame($before, $this->content($table), $table . ', ' . $origin);
            }
        }
        self::assertSame([], $wrong);
    }

    public function testTwoEqualRowsWithoutAKeyAreTwo(): void
    {
        $this->clear();
        $path = (string) $this->export()->path;
        $row = static function (): void {
            self::db()->insert('project_visit', ['name' => 'same']);
        };
        $fresh = self::getContainer()->get(FreshInstallation::class);
        $fresh->write(static function () use ($row): void {
            $row();
            $row();
        });
        self::assertSame(0, $this->import($path, dryRun: true)->tables['contact_request']['read'], 'both come from the seed');
        $row();

        // Also when a content set runs afterwards.
        foreach ([static function (): void {}, $row] as $later) {
            $fresh->write($later);

            foreach ([true, false] as $dryRun) {
                $this->assertRefused('already holds records: project_visit (1).', fn (): RecordReport => $this->import($path, $dryRun));
            }
        }
        self::assertSame(4, (int) self::db()->fetchOne('SELECT COUNT(*) FROM project_visit'));
    }

    public function testAProjectCanDeclareATableOfAnyName(): void
    {
        foreach (array_diff(self::projectTables(self::db()), ['project_visit']) as $table) {
            \assert('' !== $table);
            $this->clear();
            $this->insert($table, 1);
            $before = $this->content($table);
            $key = 'ProjectBooking' === $table ? 'Id' : 'id';
            // Together with the reference that is called like one of them.
            $declared = [new DeclaredRecords(new RecordTable('Bookings', $table, 'project_seat' === $table ? 'id place:int name' : $key . ' name', [$key])), self::getContainer()->get(CarriedAddresses::class)];
            $path = (string) $this->exporter(...$declared)->export(false)->path;
            $this->assertRefused('already holds records: ' . $table . ' (1).', fn (): RecordReport => $this->importer(...$declared)->import($path, false));
            $this->clear();
            self::assertSame(1, $this->importer(...$declared)->import($path, false)->tables[$table]['written']);
            self::assertSame($before, $this->content($table));
        }

        try {
            new RecordTable('References', 'address', 'id', source: static fn (): array => [], helper: true);
            self::fail('The name of a reference is no name of a table.');
        } catch (\LogicException $error) {
            self::assertStringContainsString('its name begins with reference:', $error->getMessage());
        }
    }

    public function testWhatTheCleanUpTouches(): void
    {
        $id = self::ID . '1';
        $rest = '.carry-0123456789abcdef';
        $goes = [
            'attachments/' . $id . $rest,
            'mail/2031/03/' . $id . '.eml' . $rest,
            'mail/2031/03/' . $id . '.eml.json' . $rest,
        ];
        $stays = [
            // Finished files, of the record file and others.
            'attachments/' . self::ID . '2', 'attachments/' . self::ID . '3', 'mail/2031/03/' . $id . '.eml', 'mail/2031/03/' . $id . '.eml.json',
            // Nearly the name of an unfinished file.
            'attachments/' . $id . '.carry', 'attachments/' . $id . '.carry-0123', 'attachments/' . self::ID . '2.carry-0123456789ABCDEF', 'attachments/' . $id . $rest . '.txt', 'attachments/' . $id . $rest . $rest, 'attachments/.' . $id . $rest,
            // The right ending, but no name or no folder of the store.
            'attachments/notes' . $rest, 'attachments/2031/' . $id . $rest, 'attachments/' . $id . '.eml' . $rest, 'mail/' . $id . '.eml' . $rest, 'mail/2031/' . $id . '.eml' . $rest, 'mail/2031/03/' . $id . $rest,
            // Of a worker, of the storage itself, and beside the stores.
            'mail/2031/03/.mail-' . $id . '-aB3xY9', 'mail/.gitkeep', 'mail/deletions.jsonl', 'mail/newsletter-erasures.jsonl', 'mail/account-erasures.jsonl', 'carry-over/older.bxr', 'carry-over/' . $id . $rest, $id . $rest,
        ];
        $this->clear();
        self::sample(self::db(), 'contact_attachment', ['id' => self::ID . '2']);
        self::sample(self::db(), 'insights_daily');
        $files = new Filesystem();
        $files->dumpFile($this->root . '/attachments/' . self::ID . '2', 'content of attachments/' . self::ID . '2');
        $written = $this->root . '/written.bxr';
        $files->rename((string) $this->exporter(...$this->declared())->export(false)->path, $written);
        $files->dumpFile($this->root . '/damaged.bxr', substr((string) file_get_contents($written), 0, -20));
        $files->chmod($this->root . '/damaged.bxr', 0600);
        $late = static function (array $row): array {
            self::sample(self::db(), 'insights_daily');

            return $row;
        };

        foreach (['dry run' => [$written, null, true], 'damaged file' => [$this->root . '/damaged.bxr', null, false], 'refused at the end' => [$written, $late, false], 'complete' => [$written, null, false]] as $case => [$path, $adapt, $dryRun]) {
            $this->clear();
            $files->remove([$this->root . '/attachments', $this->root . '/mail', $this->root . '/carry-over', $this->root . '/' . $id . $rest]);

            foreach ([...$goes, ...$stays] as $name) {
                // An erasure log is empty, so it fits every record file.
                $files->dumpFile($this->root . '/' . $name, str_ends_with($name, '.jsonl') ? '' : 'content of ' . $name);
                $files->chmod($this->root . '/' . $name, 0600);
            }
            array_map(fn (string $folder) => $files->chmod($this->root . '/' . $folder, 0700), ['attachments', 'attachments/2031', 'mail', 'mail/2031', 'mail/2031/03', 'carry-over']);

            try {
                $this->importer(...$this->declared($adapt))->import($path, $dryRun);
                self::assertContains($case, ['dry run', 'complete']);
            } catch (RecordsRefused $refused) {
                self::assertContains($case, ['damaged file', 'refused at the end'], $refused->getMessage());
            }
            $gone = array_values(array_filter([...$goes, ...$stays], fn (string $name): bool => !is_file($this->root . '/' . $name)));
            self::assertSame('complete' === $case ? $goes : [], $gone, $case);

            foreach (array_diff($stays, $gone) as $name) {
                self::assertStringEqualsFile($this->root . '/' . $name, str_ends_with($name, '.jsonl') ? '' : 'content of ' . $name, $case);
            }
        }
    }

    /** The record file lies in the store, under the name of an unfinished file, and the operator names it through a link. */
    public function testTheCleanUpSparesTheRecordFileAndWhatTookItsPlace(): void
    {
        $this->clear();
        self::sample(self::db(), 'insights_daily');
        $files = new Filesystem();
        $written = (string) $this->exporter(...$this->declared())->export(false)->path;
        $name = self::ID . '1.carry-0123456789abcdef';
        $other = self::ID . '1.carry-fedcba9876543210';
        $store = $this->root . '/attachments/';
        $changes = [
            'nothing'                     => static fn (): null => null,
            'another file took its place' => static function () use ($files, $store, $name, $other): void {
                $files->rename($store . $name, $store . $other);
                $files->dumpFile($store . $name, 'canary');
            },
            'it has another name'      => static fn () => $files->rename($store . $name, $store . $other),
            'the link leads elsewhere' => function () use ($files): void {
                $files->remove($this->root . '/share');
                $files->symlink($this->root . '/carry-over', $this->root . '/share');
            },
        ];

        foreach ($changes as $case => $change) {
            foreach ([false, true] as $deleteFile) {
                $this->clear();
                $files->remove([$store, $this->root . '/share']);
                $files->copy($written, $store . $name);
                $files->chmod($store . $name, 0600);
                $files->symlink($store, $this->root . '/share');
                $import = new CommandTester(new ImportRecordsCommand($this->importer(...$this->declared(static function (array $row) use ($change): array {
                    $change();

                    return $row;
                }))));
                self::assertSame(0, $import->execute(['file' => $this->root . '/share/' . $name, '--delete-file' => $deleteFile]), $case . $import->getDisplay());
                $left = match (true) {
                    'another file took its place' === $case => [$name => 'canary', $other => file_get_contents($written)],
                    'it has another name' === $case         => [$other => file_get_contents($written)],
                    $deleteFile                             => [],
                    default                                 => [$name => file_get_contents($written)],
                };
                $found = [];

                foreach (array_diff((array) scandir($store), ['.', '..']) as $file) {
                    $found[(string) $file] = file_get_contents($store . $file);
                }
                self::assertSame($left, $found, $case . ($deleteFile ? ', --delete-file' : ''));
                self::assertSame($deleteFile && [] !== $left, str_contains($import->getDisplay(), 'The record file was not deleted: '), $case);
            }
        }
    }

    /**
     * Both stores and one table that can stop an import at its last check.
     *
     * @param (\Closure(array<string, bool|int|string|null>): array<string, bool|int|string|null>)|null $adapt
     *
     * @return list<CarriedRecords>
     */
    private function declared(?\Closure $adapt = null): array
    {
        return [self::getContainer()->get(CarriedEnquiries::class), self::getContainer()->get(CarriedMail::class), new DeclaredRecords(new RecordTable('Statistics', 'insights_daily', 'day metric bucket hits:int', ['day'], adapt: $adapt))];
    }

    /** @param list<array{string, int|string|null}> $steps */
    private function write(string $table, array $steps): void
    {
        $fresh = self::getContainer()->get(FreshInstallation::class);

        foreach ($steps as [$who, $what]) {
            $work = function () use ($table, $what): void {
                if (\is_int($what)) {
                    $this->insert($table, $what);
                } elseif (null !== $what) {
                    $this->change($table);
                }
            };

            if ('installation' === $who) {
                $fresh->write($work);
            } else {
                $work();
            }
        }
    }

    private function insert(string $table, int $number): void
    {
        $id = self::ID . $number;
        $name = 1 === $number ? 'first' : 'second';

        if (!\in_array($table, self::projectTables(self::db()), true)) {
            \assert('' !== $table);
            self::sample(self::db(), $table, match ($table) {
                'module_settings' => ['module' => 'contact', 'setting_key' => $name],
                'insights_daily'  => ['bucket' => $name],
                'lock_keys'       => ['key_id' => $name],
                'media_folder'    => ['id' => $id, 'parent_id' => null],
                default           => ['id' => $id],
            });

            return;
        }
        $values = match ($table) {
            'project_visit' => ['name' => $name, 'photo' => 'photo of ' . $name],
            // Two rows that differ only in the second column of the key.
            'project_seat'   => ['id' => self::ID . '1', 'place' => $number, 'name' => $name],
            'ProjectBooking' => ['Id' => $id, 'name' => $name],
            default          => ['id' => $id, 'name' => $name],
        };
        self::db()->executeStatement('INSERT INTO ' . self::quoted(self::db(), $table) . ' (' . implode(', ', array_map(self::db()->quoteSingleIdentifier(...), array_keys($values))) . ') VALUES (' . implode(', ', array_fill(0, \count($values), '?')) . ')', array_values($values), array_map(static fn (string $column): ParameterType => 'photo' === $column ? ParameterType::LARGE_OBJECT : ParameterType::STRING, array_keys($values)));
    }

    /** Another value in a column that is no key; without a key only the binary column changes. */
    private function change(string $table): void
    {
        [$column, $value, $type] = match ($table) {
            'contact_deletion' => ['deleted_at', '2031-04-01 10:00:00', ParameterType::STRING],
            'insights_daily'   => ['hits', 99, ParameterType::INTEGER],
            'newsletter_list'  => ['names', '{"de":"changed"}', ParameterType::STRING],
            'module_settings'  => ['setting_value', '"changed"', ParameterType::STRING],
            'lock_keys'        => ['key_token', 'changed', ParameterType::STRING],
            'project_visit'    => ['photo', 'another photo', ParameterType::LARGE_OBJECT],
            default            => ['name', 'changed', ParameterType::STRING],
        };
        self::assertSame(1, self::db()->executeStatement('UPDATE ' . self::quoted(self::db(), $table) . ' SET ' . $column . ' = ?', [$value], [$type]));
    }

    /** @return list<array<string, mixed>> */
    private function content(string $table): array
    {
        return TableSnapshot::rows(self::db()->fetchAllAssociative('SELECT * FROM ' . self::quoted(self::db(), $table)));
    }

    private function clear(): void
    {
        $this->empty();

        foreach ([...self::projectTables(self::db()), 'media_folder', 'lock_keys'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . self::quoted(self::db(), $table));
        }
    }

    /** @return list<string> */
    private static function projectTables(Connection $db): array
    {
        $second = 'postgresql' === self::engine($db) ? ['project.booking', 'project.customer'] : [];

        return ['project_booking', 'project_visit', 'project_seat', 'address', 'customer_link', 'order', 'ProjectBooking', ...$second];
    }

    private static function dropTables(Connection $db): void
    {
        $db->executeStatement('DROP VIEW IF EXISTS ' . self::VIEW);

        foreach (self::projectTables($db) as $table) {
            if (!str_contains($table, '.')) {
                self::dropTable($db, $table);
            }
        }

        if ('postgresql' === self::engine($db)) {
            $db->executeStatement('DROP SCHEMA IF EXISTS project CASCADE');
        }
    }
}
