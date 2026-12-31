<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostCategory;
use App\Core\Blog\Domain\PostTag;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermAlias;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use Doctrine\DBAL\Connection;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class TaxonomyLifecycleTest extends KernelTestCase
{
    public function testTaxonomyMappingMatchesTheSelectedEngineMigrations(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $classes = [Post::class, PostTranslation::class, PostCategory::class, PostTag::class, Term::class, TermTranslation::class, TermAlias::class];
        $metadata = array_map($em->getClassMetadata(...), $classes);
        $schema = new SchemaTool($em)->getSchemaFromMetadata($metadata);
        $manager = $em->getConnection()->createSchemaManager();

        foreach (['blog_post', 'blog_post_translation', 'blog_post_category', 'blog_post_tag', 'blog_term', 'blog_term_translation', 'blog_term_alias'] as $table) {
            self::assertTrue($manager->createComparator()->compareTables($manager->introspectTableByUnquotedName($table), $schema->getTable($table))->isEmpty(), $table);
        }
    }

    public function testRollbackRefusesAmbiguousLegacySlugsBeforeAnyStatement(): void
    {
        $container = self::getContainer();
        $write = $container->get(WriteTaxonomy::class);
        $rows = ['translations' => [['locale' => 'en', 'name' => 'Section', 'slug' => 'section']]];
        $parent = $write->save('categories', null, $rows);
        $write->save('categories', null, [...$rows, 'parentId' => $parent]);
        $factory = $container->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261107130941::class))->getMigration()::class;
        $db = $container->get(Connection::class);
        $schema = $db->createSchemaManager()->introspectSchema();
        $before = $db->fetchAllAssociative('SELECT * FROM blog_term_translation ORDER BY id');
        $migration = new $class($db, new NullLogger());

        try {
            $migration->down($schema);
            self::fail('A flat legacy schema cannot retain the two localized paths.');
        } catch (AbortMigration $error) {
            self::assertStringContainsString('Flat rollback requires unique category slugs', $error->getMessage());
        }
        self::assertSame([], $migration->getSql());
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM blog_term_translation ORDER BY id'));
        self::assertTrue($db->createSchemaManager()->createComparator()->compareSchemas($schema, $db->createSchemaManager()->introspectSchema())->isEmpty());
    }

    public function testTrashRollbackRefusesToDiscardHiddenStateBeforeAnyStatement(): void
    {
        $container = self::getContainer();
        $container->get(DefaultCategorySeeder::class)->seed();
        $container->get(BlogRepository::class)->trashTerm(Term::DEFAULT_ID, true);
        $db = $container->get(Connection::class);
        $factory = $container->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261127063000::class))->getMigration()::class;
        $migration = new $class($db, new NullLogger());
        $schema = $db->createSchemaManager()->introspectSchema();

        try {
            $migration->down($schema);
            self::fail('Rollback must not reactivate terms hidden in Trash.');
        } catch (AbortMigration $error) {
            self::assertStringContainsString('Restore or permanently delete trashed terms', $error->getMessage());
        }
        self::assertSame([], $migration->getSql());
        $term = $container->get(BlogRepository::class)->term(Term::DEFAULT_ID);
        self::assertInstanceOf(Term::class, $term);
        self::assertTrue($term->trashed);
    }

    public function testDefaultSeedIsIdempotentAndDoesNotResurrectADeletedDefault(): void
    {
        $container = self::getContainer();
        $seed = $container->get(DefaultCategorySeeder::class);
        $seed->seed();
        $db = $container->get(Connection::class);
        $revision = $db->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [Term::TREE]);
        $seed->seed();
        self::assertSame($revision, $db->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [Term::TREE]));
        $blog = $container->get(BlogRepository::class);
        $trees = $container->get(Trees::class);
        $trees->run(Term::TREE, static function () use ($blog, $trees): void {
            $blog->deleteTerm(Term::DEFAULT_ID);
            $trees->delete(Term::TREE, Term::DEFAULT_ID, TreeChildPolicy::MoveUp);
        });
        $seed->seed();
        self::assertNull($blog->term(Term::DEFAULT_ID));
        self::assertTrue($container->get(TaxonomyRepository::class)->initialized());
        self::assertSame([], $trees->nodes(Term::TREE));
    }

    public function testMissingAncestorTranslationHidesOnlyTheCategoryAndLaterTranslationMakesItAvailable(): void
    {
        $container = self::getContainer();
        $container->get(DefaultCategorySeeder::class)->seed();
        $blog = $container->get(BlogRepository::class);
        $trees = $container->get(Trees::class);
        $parent = Uuid::v7()->toRfc4122();
        $child = Uuid::v7()->toRfc4122();
        $post = Uuid::v7()->toRfc4122();
        $trees->run(Term::TREE, static function () use ($blog, $trees, $parent, $child, $post): void {
            $trees->insertChild(Term::TREE, $parent);
            $blog->saveTerm(new Term($parent), [new TermTranslation(Uuid::v7()->toRfc4122(), $parent, 'en', 'Section', 'section')]);
            $trees->insertChild(Term::TREE, $child, $parent);
            $blog->saveTerm(new Term($child), [new TermTranslation(Uuid::v7()->toRfc4122(), $child, 'fr', 'Enfant', 'enfant', parentScope: $parent)]);
            $blog->savePost(new Post($post, [$child], 'published', new \DateTimeImmutable('2020-01-01T00:00:00Z')), [new PostTranslation(Uuid::v7()->toRfc4122(), $post, 'fr', 'Une nouvelle', 'sans-ancetre', 'Extrait', 'Contenu public')]);
        });
        $read = $container->get(ReadTaxonomy::class);
        self::assertNotContains($child, array_column($read->items('categories', 'fr')['items'], 'id'));
        self::assertSame([$parent], $read->admin('categories', $child)['missingAncestors']['fr']);
        $page = $container->get(ReadBlog::class)->detail('fr', 'sans-ancetre');
        self::assertSame('Une nouvelle', $page['title']);
        self::assertSame([], $page['categoryIds']);
        self::assertArrayNotHasKey('version', $page);
        $trees->run(Term::TREE, static function () use ($blog, $parent): void {
            $blog->saveTerm(new Term($parent), [new TermTranslation(Uuid::v7()->toRfc4122(), $parent, 'en', 'Section', 'section'), new TermTranslation(Uuid::v7()->toRfc4122(), $parent, 'fr', 'Rubrique', 'rubrique')]);
        });
        self::assertSame('rubrique/enfant', $read->admin('categories', $child)['paths']['fr']);
        self::assertSame([], $read->admin('categories', $child)['missingAncestors']['fr']);
        self::assertContains($child, array_column($read->items('categories', 'fr')['items'], 'id'));
        self::assertSame([$child], $container->get(ReadBlog::class)->detail('fr', 'sans-ancetre')['categoryIds']);
        self::assertSame(1, $blog->post($post)?->version);
    }

    public function testReassignmentUsesCurrentDatabaseMembershipRatherThanAStaleOrmSnapshot(): void
    {
        $container = self::getContainer();
        $container->get(DefaultCategorySeeder::class)->seed();
        $blog = $container->get(BlogRepository::class);
        $ids = array_map(static fn (): string => Uuid::v7()->toRfc4122(), range(1, 4));
        [$source, $target, $other, $post] = $ids;

        foreach ([$source, $target, $other] as $index => $tag) {
            $blog->saveTerm(new Term($tag, kind: TaxonomyType::Tag), [new TermTranslation(Uuid::v7()->toRfc4122(), $tag, 'en', 'Tag ' . $index, 'tag-' . $index, TaxonomyType::Tag)]);
        }
        $container->get(Transaction::class)->runWriting(static function () use ($blog, $post, $source): void {
            $blog->savePost(new Post($post, [Term::DEFAULT_ID], 'published', new \DateTimeImmutable('2020-01-01T00:00:00Z'), tagIds: [$source]), [new PostTranslation(Uuid::v7()->toRfc4122(), $post, 'en', 'Post', 'stale-taxonomy-cache', 'Excerpt', 'Unchanged body')]);
        });
        $stale = $blog->post($post);
        self::assertSame([$source], $stale?->tagIds);
        $db = $container->get(Connection::class);
        $translations = $db->fetchAllAssociative('SELECT * FROM blog_post_translation WHERE post_id = ?', [$post]);
        $db->update('blog_post', ['tag_ids' => json_encode([$source, $other], \JSON_THROW_ON_ERROR), 'version' => 2], ['id' => $post]);
        $db->insert('blog_post_tag', ['post_id' => $post, 'term_id' => $other]);
        $container->get(Transaction::class)->runWriting(static fn () => $container->get(TaxonomyRepository::class)->reassign(TaxonomyType::Tag, $source, $target));
        self::assertSame([$other, $target], $blog->post($post)?->tagIds);
        self::assertSame([Term::DEFAULT_ID], $blog->post($post)?->categoryIds);
        self::assertSame(3, $blog->post($post)?->version);
        self::assertSame('published', $blog->post($post)?->status);
        self::assertSame($translations, $db->fetchAllAssociative('SELECT * FROM blog_post_translation WHERE post_id = ?', [$post]));
        $links = $db->fetchFirstColumn('SELECT term_id FROM blog_post_tag WHERE post_id = ? ORDER BY term_id', [$post]);
        $expected = [$other, $target];
        sort($expected);
        self::assertSame($expected, $links);
    }
}
