<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\LegalRevisionConflict;
use App\Core\Site\Domain\LegalRevision;
use App\Core\Site\Infrastructure\Persistence\DoctrineLegalRevisions;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * SR-07 on the selected engine (`composer test` SQLite, `composer test:compat` MariaDB and PostgreSQL). The writers use
 * connections of their own that commit at once (two processes), so every test removes its rows afterwards.
 */
#[Group('critical')]
final class LegalRevisionsTest extends KernelTestCase
{
    private const string MIGRATION = 'DoctrineMigrations\Core\Version20261105000100';

    private const string REVISION_COLUMNS = 'DoctrineMigrations\Core\Version20261105000300';

    private const string AUTHOR = 'p27-test';

    /** @var list<Connection> */
    private array $connections = [];

    protected function tearDown(): void
    {
        if ([] !== $this->connections) {
            $this->connections[0]->delete('legal_revision', ['author_id' => self::AUTHOR]);
        }

        foreach ($this->connections as $connection) {
            $connection->close();
        }
        $this->connections = [];
        parent::tearDown();
    }

    /** Proof 1: the migrated table is the mapped one. */
    public function testTheMigratedTableMatchesTheXmlMapping(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaManager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(LegalRevision::class)])->getTable('legal_revision');
        $actual = $schemaManager->introspectTableByUnquotedName('legal_revision');

        self::assertTrue($schemaManager->createComparator()->compareTables($actual, $expected)->isEmpty(), 'The migrated table legal_revision differs from the mapping.');
    }

    public function testNothingIsPublishedUntilADraftIsPublished(): void
    {
        $writer = $this->writer();
        $draft = $writer->addDraft('privacy', 'de', 'Datenschutz', 'Text', self::AUTHOR, $this->now());

        self::assertNull($this->live($writer, 'privacy', 'de'));
        self::assertSame(1, $draft->version);

        $live = $writer->publish($draft->id, $draft->lockVersion, $this->now());

        self::assertSame($draft->id, $this->live($writer, 'privacy', 'de')?->id);
        self::assertSame(LegalRevision::PUBLISHED, $live->state);
        self::assertSame(1, $live->live);
        self::assertNull($this->live($writer, 'privacy', 'en'), 'Another locale stays unpublished.');
        self::assertNull($this->live($writer, 'imprint', 'de'), 'Another kind stays unpublished.');
    }

    /** The base is compared where it is read and recorded: a draft never records a live revision its editor did not see. */
    public function testADraftForAnUnseenLiveRevisionIsRefusedAndNothingIsWritten(): void
    {
        $writer = $this->writer();
        $first = $writer->addDraft('imprint', 'nl', 'Colofon', 'Een', self::AUTHOR, $this->now(), 0);
        $writer->publish($first->id, $first->lockVersion, $this->now());

        try {
            $writer->addDraft('imprint', 'nl', 'Colofon', 'Oud', self::AUTHOR, $this->now(), 0);
            self::fail('A draft on an unseen live revision was written.');
        } catch (LegalRevisionConflict) {
        }

        self::assertCount(1, $writer->history('imprint', 'nl'));
        self::assertSame(1, $writer->addDraft('imprint', 'nl', 'Colofon', 'Twee', self::AUTHOR, $this->now(), 1)->baseVersion);
        self::assertSame(1, $writer->addDraft('imprint', 'nl', 'Colofon', 'Drie', self::AUTHOR, $this->now())->baseVersion);
    }

    public function testPublishingANewRevisionRetiresTheOldOneAndKeepsHistory(): void
    {
        $writer = $this->writer();
        $first = $writer->addDraft('terms', 'en', 'Terms', 'One', self::AUTHOR, $this->now());
        $writer->publish($first->id, $first->lockVersion, $this->now());
        $second = $writer->addDraft('terms', 'en', 'Terms', 'Two', self::AUTHOR, $this->now());

        self::assertSame($first->id, $this->live($writer, 'terms', 'en')?->id, 'A draft does not replace the live revision.');
        self::assertSame(2, $second->version);

        $writer->publish($second->id, $second->lockVersion, $this->now()->modify('+1 hour'));

        self::assertSame($second->id, $this->live($writer, 'terms', 'en')?->id);
        $history = $writer->history('terms', 'en');
        self::assertSame([2, 1], array_map(static fn (LegalRevision $r): int => $r->version, $history));
        self::assertSame([1, null], array_map(static fn (LegalRevision $r): ?int => $r->live, $history));
        self::assertSame('One', $history[1]->body, 'A published revision keeps its content.');
        self::assertSame(LegalRevision::PUBLISHED, $history[1]->state);
    }

    /** Round 3: an edited draft publishes. */
    public function testAnEditedDraftCanBePublished(): void
    {
        $writer = $this->writer();
        $draft = $writer->addDraft('terms', 'de', 'AGB', 'First', self::AUTHOR, $this->now());
        $edited = $writer->reviseDraft($draft->id, $draft->lockVersion, 'AGB neu', 'Second', $this->now());
        $writer->publish($edited->id, $edited->lockVersion, $this->now());

        self::assertSame('Second', $this->live($writer, 'terms', 'de')?->body);
        self::assertSame('AGB neu', $this->live($writer, 'terms', 'de')->title);
    }

    /** Round 1: two publishers of one draft. */
    public function testASecondPublisherOfTheSameDraftChangesNothing(): void
    {
        $first = $this->writer();
        $second = $this->writer();
        $draft = $first->addDraft('terms', 'it', 'Termini', 'Original', self::AUTHOR, $this->now());
        $seenBySecond = $second->find($draft->id);
        self::assertInstanceOf(LegalRevision::class, $seenBySecond);
        $published = $first->publish($draft->id, $draft->lockVersion, $this->now());

        try {
            $second->publish($seenBySecond->id, $seenBySecond->lockVersion, $this->now()->modify('+1 hour'));
            self::fail('The second publish was accepted.');
        } catch (LegalRevisionConflict) {
            $live = $this->live($first, 'terms', 'it');
            self::assertEquals($published, $live, 'Content, timestamp and marker are those of the first publish.');
        }
    }

    /** Round 2: a writer holding a stale draft cannot overwrite published content, and cannot flush a stale snapshot. */
    public function testAWriterHoldingAStaleDraftCannotOverwritePublishedContent(): void
    {
        $first = $this->writer();
        $second = $this->writer();
        $draft = $first->addDraft('privacy', 'es', 'Original', 'Original body', self::AUTHOR, $this->now());
        $seenBySecond = $second->find($draft->id);
        self::assertInstanceOf(LegalRevision::class, $seenBySecond);
        $first->publish($draft->id, $draft->lockVersion, $this->now());

        try {
            $second->reviseDraft($seenBySecond->id, $seenBySecond->lockVersion, 'Overwritten', 'Overwritten body', $this->now());
            self::fail('The stale edit was accepted.');
        } catch (LegalRevisionConflict) {
            $live = $this->live($first, 'privacy', 'es');
            self::assertSame('Original body', $live?->body);
            self::assertSame('Original', $live->title);
        }
    }

    /** SR-07 (#562, comment 17958): a draft started before the live revision changed is refused; the live one stays. */
    public function testADraftBasedOnAnOlderRevisionIsNotPublished(): void
    {
        $writer = $this->writer();
        $a = $writer->addDraft('imprint', 'nl', 'A', 'Text A', self::AUTHOR, $this->now());
        $b = $writer->addDraft('imprint', 'nl', 'B', 'Text B', self::AUTHOR, $this->now());
        self::assertSame([0, 0], [$a->baseVersion, $b->baseVersion]);
        $writer->publish($a->id, $a->lockVersion, $this->now());

        try {
            $writer->publish($b->id, $b->lockVersion, $this->now()->modify('+1 hour'));
            self::fail('A draft based on an older revision was published.');
        } catch (LegalRevisionConflict) {
            self::assertSame($a->id, $this->live($writer, 'imprint', 'nl')?->id);
            self::assertSame(LegalRevision::DRAFT, $writer->find($b->id)?->state);
        }
    }

    public function testADraftBasedOnTheLiveRevisionReplacesItAndTheHistoryKeepsBoth(): void
    {
        $writer = $this->writer();
        $a = $writer->addDraft('imprint', 'nl', 'A', 'Text A', self::AUTHOR, $this->now());
        $writer->publish($a->id, $a->lockVersion, $this->now());
        $b = $writer->addDraft('imprint', 'nl', 'B', 'Text B', self::AUTHOR, $this->now());
        self::assertSame($a->version, $b->baseVersion);
        $writer->publish($b->id, $b->lockVersion, $this->now()->modify('+1 hour'));

        $history = $writer->history('imprint', 'nl');
        self::assertSame([1, null], array_map(static fn (LegalRevision $r): ?int => $r->live, $history));
        self::assertSame($b->id, $history[0]->id);
    }

    /** Two drafts based on the same live revision from two connections: the first publish wins, the second is refused. */
    public function testOfTwoDraftsBasedOnTheLiveRevisionOnlyTheFirstPublishes(): void
    {
        $first = $this->writer();
        $second = $this->writer();
        $a = $first->addDraft('imprint', 'es', 'A', 'Text A', self::AUTHOR, $this->now());
        $first->publish($a->id, $a->lockVersion, $this->now());
        $b = $first->addDraft('imprint', 'es', 'B', 'Text B', self::AUTHOR, $this->now());
        $c = $second->addDraft('imprint', 'es', 'C', 'Text C', self::AUTHOR, $this->now());
        self::assertSame([1, 1], [$b->baseVersion, $c->baseVersion]);
        $first->publish($b->id, $b->lockVersion, $this->now()->modify('+1 hour'));

        try {
            $second->publish($c->id, $c->lockVersion, $this->now()->modify('+2 hours'));
            self::fail('The second draft of the same base was published.');
        } catch (LegalRevisionConflict) {
            self::assertSame($b->id, $this->live($first, 'imprint', 'es')?->id);
            self::assertSame(LegalRevision::DRAFT, $first->find($c->id)?->state);
        }
    }

    public function testCurrentListsTheLiveRevisionAndTheLatestDraftOfEachDocument(): void
    {
        $writer = $this->writer();
        $one = $writer->addDraft('privacy', 'nl', 'One', 'Text', self::AUTHOR, $this->now());
        $writer->publish($one->id, $one->lockVersion, $this->now());
        $writer->addDraft('privacy', 'nl', 'Two', 'Text', self::AUTHOR, $this->now());
        $three = $writer->addDraft('privacy', 'nl', 'Three', 'Text', self::AUTHOR, $this->now());

        $mine = array_values(array_filter($writer->current(), static fn (LegalRevision $r): bool => self::AUTHOR === $r->authorId));

        self::assertSame(['One', 'Three'], array_map(static fn (LegalRevision $r): string => $r->title, $mine));
        self::assertSame($three->id, $mine[1]->id);
    }

    public function testAnEditAfterAnEditNeedsTheNewVersion(): void
    {
        $writer = $this->writer();
        $draft = $writer->addDraft('imprint', 'pl', 'T', 'One', self::AUTHOR, $this->now());
        $writer->reviseDraft($draft->id, $draft->lockVersion, 'T', 'Two', $this->now());

        $this->expectException(LegalRevisionConflict::class);
        $writer->reviseDraft($draft->id, $draft->lockVersion, 'T', 'Three', $this->now());
    }

    public function testThePublishedRevisionIsNeverEditedOrPublishedAgain(): void
    {
        $writer = $this->writer();
        $draft = $writer->addDraft('imprint', 'fr', 'T', 'One', self::AUTHOR, $this->now());
        $live = $writer->publish($draft->id, $draft->lockVersion, $this->now());

        try {
            $writer->reviseDraft($live->id, $live->lockVersion, 'T', 'Changed', $this->now());
            self::fail('A published revision was edited.');
        } catch (LegalRevisionConflict) {
            self::assertSame('One', $writer->find($live->id)?->body);
        }
        $this->expectException(LegalRevisionConflict::class);
        $writer->publish($live->id, $live->lockVersion, $this->now());
    }

    public function testTheDatabaseRefusesASecondLiveRevision(): void
    {
        $writer = $this->writer();
        $first = $writer->addDraft('imprint', 'fr', 'Mentions', 'A', self::AUTHOR, $this->now());
        $writer->publish($first->id, $first->lockVersion, $this->now());
        $row = ['kind' => 'imprint', 'locale' => 'fr', 'state' => 'published', 'title' => 'T', 'body' => 'B', 'author_id' => self::AUTHOR, 'created_at' => '2026-11-05 10:00:00', 'published_at' => '2026-11-05 10:00:00'];

        $this->expectException(UniqueConstraintViolationException::class);
        $this->connection()->insert('legal_revision', ['id' => 'x1', 'version' => 2, 'live' => 1] + $row);
    }

    /** Proof 4: down() removes the table with its data, up() recreates it empty (the later columns are taken off and put back around it). */
    public function testDownAndUpAgain(): void
    {
        $shared = $this->connection();
        $this->writer()->addDraft('imprint', 'de', 'T', 'B', self::AUTHOR, $this->now());

        try {
            $this->migrate('down', $shared, self::REVISION_COLUMNS);
            $this->migrate('down', $shared);
            self::assertFalse($shared->createSchemaManager()->tablesExist(['legal_revision']));
            $this->migrate('up', $shared);
            $this->migrate('up', $shared, self::REVISION_COLUMNS);
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM legal_revision'));
        } finally {
            if (!$shared->createSchemaManager()->tablesExist(['legal_revision'])) {
                $this->migrate('up', $shared);
            }

            if (!$shared->createSchemaManager()->introspectTableByUnquotedName('legal_revision')->hasColumn('base_version')) {
                $this->migrate('up', $shared, self::REVISION_COLUMNS);
            }
        }
    }

    /** The backfill follows publication chronology: a legacy draft created before the live revision was published is outdated. */
    public function testTheBackfillKeepsALegacyStaleDraftFromPublishing(): void
    {
        $shared = $this->connection();
        $row = ['kind' => 'terms', 'locale' => 'it', 'author_id' => self::AUTHOR, 'lock_version' => 1, 'title' => 'T', 'body' => 'B'];

        try {
            $this->migrate('down', $shared, self::REVISION_COLUMNS);
            $shared->insert('legal_revision', ['id' => 'p575-a', 'version' => 1, 'state' => 'published', 'live' => 1, 'created_at' => '2026-11-05 10:00:00', 'published_at' => '2026-11-05 10:05:00'] + $row);
            $shared->insert('legal_revision', ['id' => 'p575-b', 'version' => 2, 'state' => 'draft', 'live' => null, 'created_at' => '2026-11-05 10:01:00', 'published_at' => null] + $row);
            $shared->insert('legal_revision', ['id' => 'p575-d', 'version' => 4, 'state' => 'draft', 'live' => null, 'created_at' => '2026-11-05 10:05:00', 'published_at' => null] + $row);
            $shared->insert('legal_revision', ['id' => 'p575-c', 'version' => 3, 'state' => 'draft', 'live' => null, 'created_at' => '2026-11-05 10:10:00', 'published_at' => null] + $row);
            $this->migrate('up', $shared, self::REVISION_COLUMNS);
            $writer = $this->writer();

            self::assertSame([0, 0, 1], [$writer->find('p575-b')?->baseVersion, $writer->find('p575-d')?->baseVersion, $writer->find('p575-c')?->baseVersion], 'A draft created in the second of the publication counts as older.');
            $this->expectException(LegalRevisionConflict::class);
            $writer->publish('p575-b', 1, $this->now());
        } finally {
            $shared->delete('legal_revision', ['author_id' => self::AUTHOR]);
        }
    }

    /** Legacy order that P27 allowed: v2 published, draft v3 created, then v1 published; the backfill follows time, not numbers. */
    public function testTheBackfillKeepsADraftBasedOnV2FromReplacingAnOutOfOrderV1(): void
    {
        $shared = $this->connection();
        $row = ['kind' => 'privacy', 'locale' => 'nl', 'author_id' => self::AUTHOR, 'lock_version' => 1, 'title' => 'T', 'body' => 'B'];

        try {
            $this->migrate('down', $shared, self::REVISION_COLUMNS);
            $shared->insert('legal_revision', ['id' => 'p575-v1', 'version' => 1, 'state' => 'published', 'live' => 1, 'created_at' => '2026-11-05 09:00:00', 'published_at' => '2026-11-05 10:30:00'] + $row);
            $shared->insert('legal_revision', ['id' => 'p575-v2', 'version' => 2, 'state' => 'published', 'live' => null, 'created_at' => '2026-11-05 09:01:00', 'published_at' => '2026-11-05 10:00:00'] + $row);
            $shared->insert('legal_revision', ['id' => 'p575-v3', 'version' => 3, 'state' => 'draft', 'live' => null, 'created_at' => '2026-11-05 10:10:00', 'published_at' => null] + $row);
            $this->migrate('up', $shared, self::REVISION_COLUMNS);
            $writer = $this->writer();

            self::assertSame(2, $writer->find('p575-v3')?->baseVersion, 'v2 was live when the draft was created.');

            try {
                $writer->publish('p575-v3', 1, $this->now());
                self::fail('A draft based on v2 replaced the later publication of v1.');
            } catch (LegalRevisionConflict) {
                self::assertSame('p575-v1', $this->live($writer, 'privacy', 'nl')?->id);
                self::assertSame(LegalRevision::DRAFT, $writer->find('p575-v3')->state);
            }
        } finally {
            $shared->delete('legal_revision', ['author_id' => self::AUTHOR]);
        }
    }

    /** Proof 4 for P28: dropping the two columns keeps the rows, adding them back gives the defaults (base 0, no change time). */
    public function testTheColumnsOfTheBaseGoAndComeBackWithTheData(): void
    {
        $shared = $this->connection();
        $draft = $this->writer()->addDraft('terms', 'pl', 'T', 'B', self::AUTHOR, $this->now());

        try {
            $this->migrate('down', $shared, self::REVISION_COLUMNS);
            self::assertSame($draft->id, $shared->fetchOne('SELECT id FROM legal_revision WHERE author_id = ?', [self::AUTHOR]));
            $this->migrate('up', $shared, self::REVISION_COLUMNS);
            $row = $shared->fetchAssociative('SELECT base_version, updated_at FROM legal_revision WHERE id = ?', [$draft->id]);
            self::assertIsArray($row);
            self::assertSame([0, null], [(int) $row['base_version'], $row['updated_at']]);
            self::assertEquals($this->now(), $this->writer()->find($draft->id)?->changedAt(), 'A row without a change time reads its creation time.');
        } finally {
            if (!$shared->createSchemaManager()->introspectTableByUnquotedName('legal_revision')->hasColumn('base_version')) {
                $this->migrate('up', $shared, self::REVISION_COLUMNS);
            }
        }
    }

    private function live(DoctrineLegalRevisions $reader, string $kind, string $locale): ?LegalRevision
    {
        return $reader->published($kind, $locale);
    }

    private function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('2026-11-05T10:00:00Z');
    }

    /** A writer with a connection of its own, in autocommit like a separate process. */
    private function writer(): DoctrineLegalRevisions
    {
        return new DoctrineLegalRevisions($this->connection());
    }

    private function connection(): Connection
    {
        if (!self::$booted) {
            self::bootKernel();
        }
        $connection = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->connections[] = $connection;

        return $connection;
    }

    private function migrate(string $direction, Connection $shared, string $version = self::MIGRATION): void
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version($version))->getMigration()::class;
        $migration = new $class($shared, new NullLogger());
        self::assertInstanceOf(AbstractMigration::class, $migration);
        $schema = $shared->createSchemaManager()->introspectSchema();
        self::assertInstanceOf(Schema::class, $schema);
        'up' === $direction ? $migration->up($schema) : $migration->down($schema);

        foreach ($migration->getSql() as $query) {
            $shared->executeStatement($query->getStatement());
        }
    }
}
