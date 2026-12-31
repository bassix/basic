<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Contact\Application\ReplayContactDeletions;
use App\Core\Contact\Infrastructure\Persistence\CarriedEnquiries;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Contact\Infrastructure\Storage\LocalContactAttachmentFiles;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Identity\Infrastructure\Persistence\CarriedStaff;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Infrastructure\Persistence\CarriedMail;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Mail\Infrastructure\Persistence\LockedMailSnapshotStore;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ExportRecords;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Records\ImportRecords;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\CarriedTables;
use App\Core\Shared\Infrastructure\Records\DatabaseColumns;
use App\Core\Shared\Infrastructure\Records\LeftBehind;
use App\Core\Shared\Infrastructure\Records\RecordExporter;
use App\Core\Shared\Infrastructure\Records\RecordFileReader;
use App\Core\Shared\Infrastructure\Records\RecordImporter;
use App\Core\Shared\Infrastructure\Records\RecordRows;
use App\Core\Shared\Infrastructure\Records\SeededRows;
use App\Core\Shared\Infrastructure\Records\SnapshotLease;
use App\Core\Shared\Infrastructure\Records\StoragePreflight;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\AbstractLogger;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** An old and a new installation in one test database, with a private storage of their own (#2600). */
trait CarryOver
{
    use SampleRows;

    /** @var list<array{level: mixed, message: string, context: array<mixed>}> what the security log got */
    private array $logged = [];

    /** Another key than the one of the test environment. */
    private ?FieldSealer $sealer = null;

    private string $root;

    protected function setUp(): void
    {
        self::bootKernel();
        // On some systems the folder for temporary files lies behind a link itself.
        $this->root = realpath(sys_get_temp_dir()) . '/records-' . bin2hex(random_bytes(6));
        $mail = $this->root . '/mail';
        $container = self::getContainer();
        $this->prepare($container);
        // The private storage of this test, instead of the one that all tests of a checkout share.
        // The replays delete in these two stores, so they come before everything that holds one.
        $container->set(LocalContactAttachmentFiles::class, new LocalContactAttachmentFiles($this->root . '/attachments'));
        $container->set(LockedMailSnapshotStore::class, new LockedMailSnapshotStore(new FilesystemMailSnapshotStore($mail), self::db(), $mail));
        $deletions = new FilesystemContactDeletionLedger($mail);
        $container->set(FilesystemContactDeletionLedger::class, $deletions);
        $container->set(FilesystemNewsletterErasureLedger::class, new FilesystemNewsletterErasureLedger($mail));
        $container->set(FilesystemAccountErasureLedger::class, new FilesystemAccountErasureLedger($mail));
        $container->set(SnapshotLease::class, new SnapshotLease($mail));
        $container->set(CarriedMail::class, new CarriedMail(self::db(), $container->get(ForgetMailRecords::class), $mail));
        $container->set(CarriedStaff::class, new CarriedStaff(self::db(), $container->get(ReplayAccountErasures::class), $container->get(FilesystemAccountErasureLedger::class), $container->get(ResetMailRecords::class), $mail));
        $container->set(CarriedEnquiries::class, new CarriedEnquiries(self::db(), $deletions, $container->get(ReplayContactDeletions::class), $this->root . '/attachments'));
        $container->set(RecordExporter::class, $this->exporter());
        $container->set(RecordImporter::class, $this->importer());
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->root);
        parent::tearDown();
    }

    /** @param CarriedRecords ...$declared these declarations instead of those of the application */
    private function exporter(CarriedRecords ...$declared): RecordExporter
    {
        $container = self::getContainer();

        $tables = [] === $declared ? $container->get(CarriedTables::class) : new CarriedTables($declared);

        return new RecordExporter(
            $tables,
            $container->get(RecordRows::class),
            $container->get(LeftBehind::class),
            new DatabaseColumns(self::db(), $tables, $container->get(RecordRows::class)),
            $this->preflight(...$declared),
            $container->get(SnapshotLease::class),
            self::db(),
            $this->sealer ?? $container->get(FieldSealer::class),
            $container->get(Clock::class),
            $this->log(),
            $this->root . '/carry-over',
            '3.9.0',
        );
    }

    /** @param CarriedRecords ...$declared these declarations instead of those of the application */
    private function importer(CarriedRecords ...$declared): RecordImporter
    {
        $container = self::getContainer();

        $tables = [] === $declared ? $container->get(CarriedTables::class) : new CarriedTables($declared);

        return new RecordImporter(
            $tables,
            $container->get(RecordRows::class),
            new SeededRows(self::db(), $tables, $container->get(LeftBehind::class)),
            new DatabaseColumns(self::db(), $tables, $container->get(RecordRows::class)),
            $this->preflight(...$declared),
            $container->get(SnapshotLease::class),
            self::db(),
            $container->get(EntityManagerInterface::class),
            $this->sealer ?? $container->get(FieldSealer::class),
            $this->log(),
        );
    }

    private function preflight(CarriedRecords ...$declared): StoragePreflight
    {
        $container = self::getContainer();

        return new StoragePreflight([] === $declared ? $container->get(CarriedTables::class) : new CarriedTables($declared), $container->get(SnapshotLease::class), $this->root . '/carry-over');
    }

    private function log(): LoggerInterface
    {
        $keep = function (mixed $level, string $message, array $context): void {
            $this->logged[] = ['level' => $level, 'message' => $message, 'context' => $context];
        };

        return new class($keep) extends AbstractLogger {
            public function __construct(private readonly \Closure $keep)
            {
            }

            /** @param array<mixed> $context */
            public function log($level, string|\Stringable $message, array $context = []): void
            {
                ($this->keep)($level, (string) $message, $context);
            }
        };
    }

    /** @param list<string> $accepted */
    private function export(array $accepted = []): RecordReport
    {
        return self::getContainer()->get(ExportRecords::class)->export(false, $accepted);
    }

    private function import(string $path, bool $dryRun = false): RecordReport
    {
        return self::getContainer()->get(ImportRecords::class)->import($path, $dryRun);
    }

    /** @param \Closure(): RecordReport $work */
    private function assertRefused(string $message, \Closure $work): void
    {
        try {
            $work();
        } catch (RecordsRefused $refused) {
            self::assertStringContainsString($message, $refused->getMessage());

            return;
        }
        self::fail('Expected a refusal: ' . $message);
    }

    /** @return array<non-empty-string, RecordTable> */
    private function tables(): array
    {
        return self::getContainer()->get(CarriedTables::class)->tables();
    }

    /**
     * @param array<string, RecordTable> $tables
     *
     * @return array<string, list<array<string, bool|int|string|null>>>
     */
    private function rows(array $tables): array
    {
        $rows = self::getContainer()->get(RecordRows::class);

        return array_map(static fn (RecordTable $table): array => iterator_to_array($rows->read($table), false), $tables);
    }

    /**
     * @param list<string> $former
     * @param string|null  $of     another language of this page
     */
    private function page(string $type, string $path, array $former, ?string $slug = null, string $locale = 'de', ?string $of = null): string
    {
        $id = $of ?? Uuid::v7()->toRfc4122();

        if (null === $of) {
            self::sample(self::db(), 'page', ['id' => $id, 'type' => $type]);
        }
        self::sample(self::db(), 'page_translation', ['page_id' => $id, 'locale' => $locale, 'slug' => $slug ?? basename($path)]);

        foreach ([$path, ...$former] as $address) {
            self::sample(self::db(), 'page_path', ['page_id' => $id, 'entry_id' => null, 'locale' => $locale, 'path' => $address, 'path_key' => hash('sha256', $address), 'current' => $address === $path]);
        }

        return $id;
    }

    /** @param list<string> $former */
    private function group(string $path, array $former): string
    {
        $entry = Uuid::v7()->toRfc4122();

        foreach ([$path, ...$former] as $address) {
            self::sample(self::db(), 'page_path', ['page_id' => null, 'entry_id' => $entry, 'locale' => 'de', 'path' => $address, 'path_key' => hash('sha256', $address), 'current' => $address === $path]);
        }

        return $entry;
    }

    /** @return array<string, list<array<string, bool|int|string|null>>> by table, as the file has them */
    private function rowsOf(string $path): array
    {
        $file = RecordFileReader::open($path, $this->sealer ?? self::getContainer()->get(FieldSealer::class));
        $rows = [];

        while (null !== ($record = $file->next())) {
            if (\is_string($record['table'] ?? null) && \is_array($record['row'] ?? null)) {
                /** @var array<string, bool|int|string|null> $row */
                $row = $record['row'];
                $rows[$record['table']][] = $row;
            }
            $left = \is_int($record['size'] ?? null) ? $record['size'] : 0;

            while ($left > 0) {
                $left -= \strlen($file->bytes());
            }
        }

        return $rows;
    }

    private function empty(): void
    {
        self::db()->executeStatement('UPDATE customer SET default_billing_address_id = NULL, default_shipping_address_id = NULL, main_person_id = NULL');
        self::db()->executeStatement('UPDATE legacy_customer SET default_id = NULL');
        $tables = array_keys(array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper));

        foreach (['customer_account', 'customer_contact', 'customer_person', 'customer_address', 'customer_registration', 'invitation', 'legacy_customer_address', 'legacy_customer', ...$tables, 'page_path', 'page_translation', 'page', 'public_address', 'blog_post_translation', 'media_asset', 'messenger_messages', 'mail_content_erasure', 'fixture_load'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
        CustomerNumberRegister::clear(self::db());
        // A seeder asks the entity manager whether its row is there; the deleted one must be forgotten.
        self::getContainer()->get(EntityManagerInterface::class)->clear();
    }

    /** For a class that replaces a service before anything uses it. */
    private function prepare(ContainerInterface $container): void
    {
    }

    private function rebuild(): void
    {
        $this->empty();
        new Filesystem()->remove([$this->root . '/attachments', $this->root . '/mail/2031']);
        $this->seedTarget();
    }

    private function seedTarget(): void
    {
        $this->seeded(static function (): void {
            self::getContainer()->get(SettingsSeeder::class)->seed();
            self::getContainer()->get(DefaultNewsletterListSeeder::class)->seed();
        });
    }

    /** What the base seed or a content set writes into the new installation. */
    private function seeded(\Closure $work): void
    {
        self::getContainer()->get(FreshInstallation::class)->write($work);
    }
}
