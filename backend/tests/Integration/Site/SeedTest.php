<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Mail\Application\VerifyMailAccountSmtp;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Core\Site\Domain\GreetingName;
use App\Core\Site\Domain\GreetingNameEntry;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\SeedWithoutKeyKernel;
use App\Tests\Support\SettingsEdit;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Process\Process;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Uid\UuidV7;

#[Group('critical')]
#[Group('serial')]
final class SeedTest extends KernelTestCase
{
    public function testProductionSeedNeedsNoCredentialKeyAndStillSeedsRequiredDefaults(): void
    {
        // Keep the test database and rollback, but wire the real vault as production with no key.
        // An eager verifier would construct that vault and throw before the optional seeder can run.
        $kernel = new SeedWithoutKeyKernel('test', true);

        try {
            // PHP retains compiler classes after shutdown; build outside the long-lived PHPUnit process.
            // The child gets the memory of the suite, as the image gives it: the build needs more than PHP's 128 MB.
            $compile = new Process([PHP_BINARY, '-d', 'memory_limit=' . ini_get('memory_limit'), 'tests/Support/kernel-console.php', 'seed-container'], $kernel->getProjectDir(), ['APP_ENV' => 'test'], timeout: 30);
            self::assertSame(0, $compile->run(), $compile->getErrorOutput());
            $kernel->boot();
            $container = $kernel->getContainer()->get('test.service_container');
            $sink = $container->get(SeedSinkMailAccount::class);
            $verification = new \ReflectionProperty(SeedSinkMailAccount::class, 'verification')->getValue($sink);
            self::assertInstanceOf(VerifyMailAccountSmtp::class, $verification);
            $reflection = new \ReflectionClass(VerifyMailAccountSmtp::class);
            self::assertTrue($reflection->isUninitializedLazyObject($verification));

            $em = $container->get(EntityManagerInterface::class);
            self::assertNull($em->find(Settings::class, 1));
            self::assertSame(0, $em->getRepository(NewsletterList::class)->count([]));
            $command = new CommandTester(new Application($kernel)->find('app:seed'));
            self::assertSame(0, $command->execute([]));
            self::assertStringNotContainsString('WARNING', $command->getDisplay());
            self::assertTrue($reflection->isUninitializedLazyObject($verification));
            self::assertNotNull($em->find(Settings::class, 1));
            self::assertNotNull($em->getRepository(NewsletterList::class)->findOneBy(['key' => 'newsletter']));
        } finally {
            $kernel->shutdown();
            new Filesystem()->remove($kernel->getCacheDir());
        }
    }

    public function testOptionalSinkRunsLast(): void
    {
        self::bootKernel();
        $command = self::getContainer()->get(SeedCommand::class);
        $seeders = new \ReflectionProperty(SeedCommand::class, 'seeders')->getValue($command);
        self::assertIsIterable($seeders);
        $classes = [];

        foreach ($seeders as $seeder) {
            self::assertInstanceOf(Seeder::class, $seeder);
            $classes[] = $seeder::class;
        }
        self::assertGreaterThan(1, count($classes));
        self::assertSame(SeedSinkMailAccount::class, end($classes));
        self::assertCount(1, array_keys($classes, SeedSinkMailAccount::class, true));
    }

    public function testSeedIsIdempotentAndPreservesChangedNames(): void
    {
        $kernel = self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $repository = $em->getRepository(GreetingNameEntry::class);
        $command = new CommandTester(new Application($kernel)->find('app:seed'));
        self::assertSame(0, $command->execute([]));
        $entries = $repository->findBy([], ['id' => 'ASC']);
        self::assertGreaterThanOrEqual(30, count($entries));
        $before = array_map(static fn (GreetingNameEntry $entry): array => [$entry->id, $entry->name->value], $entries);

        foreach ($entries as $entry) {
            self::assertLessThanOrEqual(12, mb_strlen($entry->name->value));
            self::assertInstanceOf(UuidV7::class, Uuid::fromString($entry->id));
        }
        self::assertSame(0, $command->execute([]));
        $em->clear();
        self::assertSame($before, array_map(static fn (GreetingNameEntry $entry): array => [$entry->id, $entry->name->value], $repository->findBy([], ['id' => 'ASC'])));
        $entry = $repository->find($entries[0]->id);
        self::assertNotNull($entry);
        $entry->name = new GreetingName('Changed');
        $em->flush();
        self::assertSame(0, $command->execute([]));
        $em->clear();
        self::assertSame('Changed', $repository->find($entry->id)?->name->value);
        self::assertCount(count($before), $repository->findAll());
    }

    public function testOperatorAndSettingsSeedOnceAndNeverOverwrite(): void
    {
        $kernel = self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $connection = $em->getConnection();
        $command = new CommandTester(new Application($kernel)->find('app:seed'));
        $dump = static fn (): array => [TableSnapshot::table($connection, 'operators'), TableSnapshot::table($connection, 'settings')];

        self::assertSame(0, $command->execute([]));
        $first = $dump();
        self::assertCount(1, $first[0]);
        self::assertCount(1, $first[1]);
        self::assertSame(0, $command->execute([]));
        self::assertSame($first, $dump(), 'A second seed run must change nothing.');

        $em->clear();
        $operator = $em->find(Operator::class, 1);
        $settings = $em->find(Settings::class, 1);
        self::assertNotNull($operator);
        self::assertNotNull($settings);
        SettingsEdit::apply($settings, siteName: 'Renamed Site', locales: ['de'], defaultLocale: 'de');
        OperatorEdit::apply($operator, legalName: 'Renamed GmbH');
        OperatorEdit::apply($operator, contactRecipients: ['changed-recipient@internal.invalid']);
        $em->flush();
        $changed = $dump();

        self::assertSame(0, $command->execute([]));
        self::assertSame($changed, $dump(), 'Changed values must survive the seed.');
        self::assertNotSame($first, $changed);
        self::assertStringContainsString('Renamed GmbH', json_encode($dump(), \JSON_THROW_ON_ERROR));
        // The persisted json round-trips as lists (portable json type on all three engines).
        $em->clear();
        self::assertSame(['changed-recipient@internal.invalid'], $em->find(Operator::class, 1)?->contactRecipients);
        self::assertSame(['de'], $em->find(Settings::class, 1)?->locales);
    }

    public function testMigratedOperatorAndSettingsTablesMatchTheXmlMapping(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaManager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Operator::class), $em->getClassMetadata(Settings::class)]);

        foreach (['operators', 'settings'] as $table) {
            $difference = $schemaManager->createComparator()->compareTables($schemaManager->introspectTableByUnquotedName($table), $expected->getTable($table));
            self::assertTrue($difference->isEmpty(), 'The migrated table differs from the mapping: ' . $table);
        }
    }

    public function testMigratedTableMatchesTheXmlMapping(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaManager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(GreetingNameEntry::class)]);
        $difference = $schemaManager->createComparator()->compareTables(
            $schemaManager->introspectTableByUnquotedName('greeting_names'),
            $expected->getTable('greeting_names'),
        );
        self::assertTrue($difference->isEmpty());
    }

    public function testMigratedLockTableWorksWithTheDoctrineStore(): void
    {
        self::bootKernel();
        $connection = self::getContainer()->get(EntityManagerInterface::class)->getConnection();
        // lock_keys is hidden from the schema manager by the dbal schema_filter; query it directly.
        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM lock_keys'));
        $store = new DoctrineDbalStore($connection, gcProbability: 0);
        $key = new Key('issue-83-test');
        $store->save($key);
        self::assertTrue($store->exists($key));
        $store->delete($key);
        self::assertFalse($store->exists($key));
    }
}
