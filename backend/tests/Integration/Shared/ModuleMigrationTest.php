<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\MarkdownComments;
use App\Core\Shared\Application\MarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Application\ProjectPrivacy;
use App\Core\Shared\Application\ProjectRetention;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ModuleState;
use App\Core\Shared\Infrastructure\Markdown\CommonMarkComments;
use App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates;
use App\Core\Shared\Presentation\Api\ModuleController;
use App\Core\Site\Infrastructure\ProjectPrivacyWarmer;
use App\Tests\Support\AllTables;
use App\Tests\Support\CommittedSettings;
use App\Tests\Support\FixedClock;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Types\Types;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Metadata\AvailableMigration;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

#[Group('critical')]
final class ModuleMigrationTest extends KernelTestCase
{
    use AllTables;
    use CommittedSettings;

    public function testAnActiveProjectModuleNeedsConfirmationWhenItAddsAFragment(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $clock = new FixedClock();
        $id = 'project_services';
        $definitions = [$id => ['default' => false, 'requires' => [], 'available' => true, 'core' => false] + StarterModules::effective()['statistics']];
        $old = new ModuleGate($definitions, new DoctrineModuleStates($db, $clock, $definitions), new NullLogger());
        $old->change($id, true);
        self::assertTrue($old->isActive($id));
        $before = $db->fetchAssociative('SELECT * FROM module_state WHERE module_id = ?', [$id]);

        $probe = self::createStub(ProjectRetention::class);
        $definitions[$id]['fragment'] = ['provider' => ['support.example.org'], 'probe' => $probe::class];
        $markdown = self::createStub(MarkdownRenderer::class);
        $markdown->method('toSafeHtml')->willReturn('Support');
        $legal = new LegalMarkdown($markdown, self::createStub(MarkdownComments::class));
        $privacy = new ProjectPrivacy(new SiteLanguages(['en']), $legal, [$id => [
            'texts' => ['en' => 'Support'], 'providers' => ['support.example.org'],
        ]], [$id => $probe]);
        $logger = self::createStub(LoggerInterface::class);
        $events = [];
        $logger->method('info')->willReturnCallback(static function (string $message) use (&$events): void {
            $events[] = $message;
        });
        $gate = new ModuleGate($definitions, new DoctrineModuleStates($db, $clock, $definitions), $logger, projects: $privacy);
        self::assertFalse($gate->isActive($id));
        $controller = new ModuleController($gate, self::createStub(Security::class), $privacy);
        $request = static fn (string $body): Request => Request::create('/api/admin/modules/' . $id, 'PUT', server: ['CONTENT_TYPE' => 'application/json'], content: $body);

        $activate = ['active' => true, 'confirmed' => true, 'confirmPrivacy' => true];
        $version = static function (ModuleController $api) use ($id): string {
            $rows = json_decode((string) $api->index()->getContent(), true, flags: \JSON_THROW_ON_ERROR);

            return array_column($rows, null, 'id')[$id]['disclosure']['version'];
        };
        $stale = [];

        foreach ([['Support', 'old.example.org'], ['Old text', 'support.example.org']] as [$text, $host]) {
            $previous = new ProjectPrivacy(new SiteLanguages(['en']), $legal, [$id => [
                'texts' => ['en' => $text], 'providers' => [$host],
            ]], [$id => $probe]);
            $stale[] = $activate + ['disclosureVersion' => $version(new ModuleController($gate, self::createStub(Security::class), $previous))];
        }

        foreach ([['active' => true, 'confirmed' => true], $activate, ...$stale] as $body) {
            try {
                $controller->update($request(json_encode($body, \JSON_THROW_ON_ERROR)), $id);
                self::fail('An old switch cannot confirm a new disclosure.');
            } catch (UnprocessableEntityHttpException) {
                self::assertSame($before, $db->fetchAssociative('SELECT * FROM module_state WHERE module_id = ?', [$id]));
                self::assertFalse($gate->isActive($id));
                self::assertSame([], $events);
            }
        }

        $controller->update($request(json_encode($activate + ['disclosureVersion' => $version($controller)], \JSON_THROW_ON_ERROR)), $id);
        self::assertTrue(new DoctrineModuleStates($db, $clock, $definitions)->active($id));

        self::assertSame(['Module state changed.'], $events);

        // The new deployment reads the same confirmed row with a different compiled translation.
        $replacement = new ProjectPrivacy(new SiteLanguages(['en', 'de']), new LegalMarkdown(self::getContainer()->get(MarkdownRenderer::class), new CommonMarkComments()), [$id => [
            'texts' => ['en' => 'Support', 'de' => '[ref]: https://example.org'], 'providers' => ['support.example.org'],
        ]], [$id => $probe]);
        $saved = new DoctrineModuleStates($db, $clock, $definitions);
        self::assertTrue($saved->active($id));
        self::assertFalse(new ModuleGate($definitions, $saved, new NullLogger(), projects: $replacement)->isActive($id));
        self::assertTrue($gate->isActive($id));

        try {
            new ProjectPrivacyWarmer($replacement)->warmUp('unused');
            self::fail('A release with an invisible translation must fail warmup.');
        } catch (\InvalidArgumentException $exception) {
            self::assertStringContainsString('project_services in de', $exception->getMessage());
        }

        $gate->change($id, false);
        self::assertFalse(new DoctrineModuleStates($db, $clock, $definitions)->active($id));
    }

    public function testAnActiveModuleNeedsFreshConfirmationWhenItRegainsAFragment(): void
    {
        $console = new Application(self::bootKernel());
        $db = self::getContainer()->get(Connection::class);
        $clock = new FixedClock();
        $id = 'project_retired';
        $fragment = [$id => ['default' => false, 'fragment' => []]];
        $states = new DoctrineModuleStates($db, $clock, $fragment);
        $states->save($id, true);
        $at = $states->lastSwitch($id);
        $states->clearObsoleteConfirmations();
        self::assertTrue($states->active($id));

        $plain = new DoctrineModuleStates($db, $clock, [$id => ['default' => false]]);
        self::assertSame(0, new CommandTester($console->find('app:seed'))->execute([]));
        self::assertTrue(new DoctrineModuleStates($db, $clock, $fragment)->active($id));
        self::assertSame(0, new CommandTester($console->find('app:modules:clear-obsolete-confirmations'))->execute([]));
        self::assertTrue($plain->active($id));
        self::assertEquals($at, $plain->lastSwitch($id));

        $restored = new DoctrineModuleStates($db, $clock, $fragment);
        $restored->clearObsoleteConfirmations();
        self::assertFalse($restored->active($id));
        $restored->save($id, true);
        self::assertTrue(new DoctrineModuleStates($db, $clock, $fragment)->active($id));
        $restored->clearObsoleteConfirmations(true);
        self::assertFalse(new DoctrineModuleStates($db, $clock, $fragment)->active($id));
    }

    #[TestWith([false, null])]
    #[TestWith([true, null])]
    #[TestWith([null, null])]
    #[TestWith([false, true])]
    #[TestWith([false, false])]
    #[TestWith([true, false])]
    #[TestWith([null, null, false])]
    public function testOnlyASavedOptOutWithoutAStatisticsChoiceCreatesAnInactiveModule(?bool $enabled, ?bool $choice, bool $hasSettings = true): void
    {
        $db = self::getContainer()->get(Connection::class);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261220120000::class))->getMigration()::class;
        $schema = $db->createSchemaManager()->introspectSchema();
        $select = "SELECT * FROM module_state WHERE module_id = 'statistics'";

        if ($hasSettings) {
            $this->commitSettings($db, 50);
            $db->update('settings', ['usage_enabled' => $enabled], ['id' => 1], ['usage_enabled' => Types::BOOLEAN]);
        }

        if (null !== $choice) {
            $db->insert('module_state', ['module_id' => 'statistics', 'active' => $choice, 'updated_at' => '2025-01-01 00:00:00'], ['active' => Types::BOOLEAN]);
        }
        $before = $db->fetchAssociative($select);
        $settings = $db->fetchAssociative('SELECT * FROM settings WHERE id = 1');
        $migration = new $class($db, new NullLogger());
        $migration->up($schema);

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        self::assertSame($settings, $db->fetchAssociative('SELECT * FROM settings WHERE id = 1'));

        if (false === $enabled && null === $choice) {
            self::assertSame(1, (int) $db->fetchOne("SELECT COUNT(*) FROM module_state WHERE module_id = 'statistics' AND active = FALSE AND updated_at IS NOT NULL"));
        } else {
            self::assertSame($before, $db->fetchAssociative($select));
        }
    }

    /** @param non-empty-string $updatedAt */
    #[TestWith(['2026-11-20 08:00:01', true, true], 'the row of the upgrade')]
    #[TestWith(['2026-11-20 08:00:05', true, true], 'the same row at the end of a run of 2.5 seconds, rounded up')]
    #[TestWith(['2026-11-20 08:00:06', true, false], 'just after the run')]
    #[TestWith(['2026-11-20 07:59:59', true, false], 'just before the run')]
    #[TestWith(['2026-11-20 08:10:01', true, false], 'switched off and on ten minutes after the upgrade')]
    #[TestWith(['2026-11-20 09:00:02', true, false], 'a database server east of UTC cannot be told from a switch')]
    #[TestWith(['2026-11-20 08:00:02', false, false], 'switched off by a later migration of the same upgrade')]
    #[TestWith(['2026-11-20 08:00:02', true, false, null], 'marked as executed without a run')]
    #[TestWith(['2026-11-20 08:00:02', true, false, null, false], 'no record of the earlier migration')]
    public function testOnlyTheStatisticsRowThatTheUpgradeWroteIsNoSwitchOfTheOperator(string $updatedAt, bool $active, bool $moves, ?int $milliseconds = 2500, bool $recorded = true): void
    {
        $db = self::getContainer()->get(Connection::class);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261223170000::class))->getMigration()::class;
        $earlier = ['version' => \DoctrineMigrations\Core\Version20261119000100::class];
        self::assertSame(1, $recorded ? $db->update('doctrine_migration_versions', ['executed_at' => '2026-11-20 08:00:01', 'execution_time' => $milliseconds], $earlier) : $db->delete('doctrine_migration_versions', $earlier));
        $db->insert('module_state', ['module_id' => 'statistics', 'active' => $active, 'updated_at' => $updatedAt], ['active' => Types::BOOLEAN]);
        $db->insert('module_state', ['module_id' => 'newsletter', 'active' => $active, 'updated_at' => $updatedAt], ['active' => Types::BOOLEAN]);

        $migration = new $class($db, new NullLogger());
        $migration->up($db->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
        self::assertStringStartsWith($moves ? DoctrineModuleStates::NEVER_SWITCHED : $updatedAt, (string) $db->fetchOne("SELECT updated_at FROM module_state WHERE module_id = 'statistics'"));
        self::assertStringStartsWith($updatedAt, (string) $db->fetchOne("SELECT updated_at FROM module_state WHERE module_id = 'newsletter'"));
    }

    public function testSelectedEngineMappingAndSqliteUpgradeBackfill(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $sm = $em->getConnection()->createSchemaManager();
        $mapping = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(ModuleState::class)])->getTable('module_state');
        self::assertTrue($sm->createComparator()->compareTables($sm->introspectTableByUnquotedName('module_state'), $mapping)->isEmpty());
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261119000100::class))->getMigration()::class;

        foreach ([false, true] as $hasData) {
            $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

            try {
                $db->executeStatement('CREATE TABLE newsletter_subscriber (id VARCHAR(36) NOT NULL)');
                $db->executeStatement('CREATE TABLE insights_daily (hits INT NOT NULL)');

                if ($hasData) {
                    $db->insert('newsletter_subscriber', ['id' => 'existing']);
                    $db->insert('insights_daily', ['hits' => 1]);
                }
                $migration = new $class($db, new NullLogger());
                $migration->up($db->createSchemaManager()->introspectSchema());

                foreach ($migration->getSql() as $query) {
                    $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
                }
                self::assertSame($hasData ? ['newsletter', 'statistics'] : [], $db->fetchFirstColumn('SELECT module_id FROM module_state ORDER BY module_id'));
                self::assertSame($hasData ? 2 : 0, (int) $db->fetchOne('SELECT COUNT(*) FROM module_state WHERE active = TRUE AND updated_at IS NOT NULL'));
                self::assertSame($hasData ? 1 : 0, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));

                $db->insert('module_state', ['module_id' => 'project_services', 'active' => true, 'updated_at' => '2031-01-01 00:00:00'], ['active' => Types::BOOLEAN]);
                $select = "SELECT * FROM module_state WHERE module_id = 'project_services'";
                $legacy = $db->fetchAssociative($select);
                $fragment = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261228173000::class))->getMigration()::class;

                foreach (['up', 'down'] as $direction) {
                    $upgrade = new $fragment($db, new NullLogger());
                    $schema = $db->createSchemaManager()->introspectSchema();

                    if ('up' === $direction) {
                        $upgrade->up($schema);
                    } else {
                        $upgrade->down($schema);
                    }

                    foreach ($upgrade->getSql() as $query) {
                        $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
                    }

                    if ('up' === $direction) {
                        $states = new DoctrineModuleStates($db, new FixedClock(), ['project_services' => ['default' => false, 'fragment' => []]]);
                        self::assertFalse($states->active('project_services'));
                    }
                }
                self::assertSame($legacy, $db->fetchAssociative($select));
            } finally {
                $db->close();
            }
        }
    }

    /**
     * R-42-13: the namespace of project modules covers table names. The migrations of the selected engine built this
     * database; where no migration of a build-out took part, a table in the namespace can only come from the starter.
     */
    public function testWithoutAMigrationOfABuildOutNoTableLiesInTheNamespaceOfProjectModules(): void
    {
        self::bootKernel();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $ofABuildOut = array_filter(
            $factory->getMigrationRepository()->getMigrations()->getItems(),
            static fn (AvailableMigration $migration): bool => str_starts_with((string) $migration->getVersion(), 'DoctrineMigrations\\Project\\'),
        );
        $tables = self::allTables(self::getContainer()->get(EntityManagerInterface::class)->getConnection());

        self::assertContains('insights_daily', $tables, 'The tables without ORM mapping are looked at as well.');
        self::assertSame([], [] === $ofABuildOut ? array_values(array_filter($tables, ProjectNamespace::reserves(...))) : []);
    }
}
