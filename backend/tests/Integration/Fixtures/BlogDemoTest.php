<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\DemoBackup;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Domain\TreeStructure;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\RecordingDemoBackup;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\ApplicationTester;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Uid\Uuid;

final class BlogDemoTest extends KernelTestCase
{
    use ManagedPageFixtures;

    public function testDemoIsTranslatedRecentCategorizedAndKeepsDraftAndScheduledPostsPrivate(): void
    {
        $kernel = self::bootKernel();
        $container = self::getContainer();
        $container->get(DefaultCategorySeeder::class)->seed();
        $blog = $container->get(BlogRepository::class);
        $now = $container->get(Clock::class)->now();
        self::assertSame(0, $blog->countPosts(null, null, null), 'The starter seed creates no posts.');
        $command = new CommandTester(new Application($kernel)->find('app:fixtures'));
        self::assertSame(2, $command->execute(['set' => 'unknown']));
        self::assertSame(0, $blog->countPosts(null, null, null));
        self::assertTrue($container->get(BlogDemo::class)->load());
        self::assertSame(26, $blog->countPosts(null, null, null));
        self::assertCount(6, $blog->terms());
        $listing = array_find($container->get(PageStore::class)->all(), static fn (ManagedPage $page): bool => 'listing' === $page->kind);
        self::assertInstanceOf(ManagedPage::class, $listing);
        self::assertCount(26, $listing->members, 'A fresh empty listing selects the imported demo placements.');

        // This checks fixture completeness and public visibility, not a locale render matrix (#706).
        foreach (BlogContent::LOCALES as $locale) {
            self::assertSame(24, $blog->countPosts($now, $locale, null));
            $posts = $blog->posts($now, $locale, null, 0, 100);
            self::assertEquals($now->modify('-2 days'), $posts[0]->publishedAt);
            self::assertEquals($now->modify('-270 days'), $posts[23]->publishedAt);
            self::assertGreaterThanOrEqual(9, \count(array_unique(array_map(static fn ($post): string => $post->publishedAt?->format('Y-m') ?? '', $posts))));
            $event = $blog->translation($locale, match ($locale) {
                'de'    => 'eine-offene-lesestunde',
                'pl'    => 'otwarte-spotkanie-z-tekstem',
                'fr'    => 'une-heure-de-lecture-ouverte',
                'es'    => 'una-hora-abierta-de-lectura',
                'nl'    => 'een-open-leesuur',
                'it'    => 'unora-di-lettura-aperta',
                default => 'an-open-reading-hour',
            });
            self::assertNotNull($event);
            $publishedAt = $blog->post($event->postId)?->publishedAt;
            self::assertNotNull($publishedAt);
            $eventDate = $publishedAt->modify('+14 days')->format('Y-m-d');
            self::assertStringContainsString($eventDate, $event->excerpt);
            self::assertStringContainsString($eventDate, $event->bodyMarkdown);
            self::assertStringNotContainsString('{{eventDate}}', $event->excerpt . $event->bodyMarkdown);
        }

        foreach ($blog->terms() as $term) {
            if (Term::DEFAULT_ID !== $term->id) {
                self::assertGreaterThan(0, $blog->countPosts($now, 'en', $term->id));
            }
        }
        $entities = $container->get(EntityManagerInterface::class);
        self::assertSame(182, $entities->getRepository(PostTranslation::class)->count([]));
        self::assertNotNull($entities->find(FixtureLoad::class, BlogDemo::RECEIPT));
    }

    public function testDemoPlacementIncludesOnlyItsOwnFreshImportAndNeverUnrelatedOperatorContent(): void
    {
        $container = self::getContainer();
        $id = $container->get(WriteBlog::class)->save(null, ['status' => 'draft', 'translations' => [['locale' => 'en', 'title' => 'Operator content', 'slug' => 'operator-owned-content', 'excerpt' => 'Kept separate', 'bodyMarkdown' => 'This content must not acquire a Page or Blog membership implicitly.']]]);
        self::assertTrue($container->get(BlogDemo::class)->load());
        $pages = $container->get(PageStore::class)->all();
        self::assertCount(27, $pages);
        self::assertNotContains($id, array_map(static fn ($page): ?string => $page->contentId, $pages));
        self::assertNotNull($container->get(BlogRepository::class)->post($id));
    }

    /** @return iterable<string, array{int}> */
    public static function populatedSelections(): iterable
    {
        yield 'ordered operator selection' => [2];

        yield 'selection at the member limit' => [1000];
    }

    #[DataProvider('populatedSelections')]
    public function testDemoKeepsPopulatedListingSelectionSettingsAndRepeatedImportUnchanged(int $memberCount): void
    {
        // Use production query instrumentation for the 1,000-member boundary, without retained debug backtraces.
        self::bootKernel(['debug' => false]);
        $container = self::getContainer();
        $container->get(NavigationSeeder::class)->seed();
        $pages = $container->get(PageStore::class);
        $trees = $container->get(Trees::class);
        $treeStore = $container->get(TreeStore::class);
        $entries = $container->get(NavigationStore::class);
        $blog = $container->get(BlogRepository::class);
        $contentId = $container->get(WriteBlog::class)->save(null, ['status' => 'draft', 'translations' => [['locale' => 'en', 'title' => 'Retained editorial content', 'slug' => 'retained-editorial-content', 'excerpt' => 'Operator excerpt', 'bodyMarkdown' => 'Operator body remains intact.']]]);
        $listing = array_find($pages->all(), static fn (ManagedPage $page): bool => 'listing' === $page->kind);
        self::assertInstanceOf(ManagedPage::class, $listing);
        $curated = $pages->run(fn (): ManagedPage => $trees->run(NavigationEntry::TREE, function () use ($pages, $trees, $treeStore, $entries, $listing, $contentId, $memberCount): ManagedPage {
            $pages->fence();
            $members = [];
            $structure = new TreeStructure($trees->nodes(NavigationEntry::TREE));

            for ($index = 0; $index < $memberCount; ++$index) {
                $id = Uuid::v7()->toRfc4122();
                $owner = Uuid::v7()->toRfc4122();
                $labels = ['en' => 'Operator member ' . $index];
                $structure->insert($owner, $listing->ownerId, null);
                $entries->save(new NavigationEntry($owner, $labels, 'managed', $id));
                $pages->save(new ManagedPage($id, $owner, 'page', $labels, ['en' => ['slug' => 'operator-member-' . $index, 'automatic' => false]], $contentId));
                $members[] = $id;
            }
            $treeStore->save(NavigationEntry::TREE, $structure->positions());
            $curated = new ManagedPage($listing->id, $listing->ownerId, 'listing', ['en' => 'Operator news', 'de' => 'Operator selection'], ['en' => ['slug' => 'blog', 'automatic' => false], 'de' => ['slug' => 'editorial-selection', 'automatic' => false]], null, array_reverse($members), 'news', false, 8);
            $pages->save($curated);

            return $curated;
        }));
        $beforeContent = $blog->post($contentId);
        $beforeTranslations = $blog->postTranslations($contentId);
        $demo = $container->get(BlogDemo::class);
        self::assertTrue($demo->load());
        self::assertEquals($curated, $pages->get($listing->id), 'Import must preserve the exact curated selection, order, settings and version.');
        self::assertCount($memberCount + 27, $pages->all());
        self::assertSame(27, $blog->countPosts(null, null, null));
        self::assertEquals($beforeContent, $blog->post($contentId));
        self::assertEquals($beforeTranslations, $blog->postTranslations($contentId));
        $afterPages = $pages->all();
        $afterTree = $trees->nodes(NavigationEntry::TREE);
        self::assertFalse($demo->load());
        self::assertEquals($afterPages, $pages->all(), 'Repeated imports must not add placements or change selections or versions.');
        self::assertEquals($afterTree, $trees->nodes(NavigationEntry::TREE));
        self::assertSame(27, $blog->countPosts(null, null, null));
    }

    public function testCategoryPositionsFollowExistingOperatorCategoriesWithoutCollisions(): void
    {
        $container = self::getContainer();
        $container->get(DefaultCategorySeeder::class)->seed();
        $blog = $container->get(BlogRepository::class);
        $blog->saveTerm(new Term(Uuid::v7()->toRfc4122(), 12), []);
        $container->get(BlogDemo::class)->load();
        $positions = array_map(static fn (Term $term): int => $term->sortOrder, $blog->terms());
        sort($positions);
        self::assertSame([0, 12, 13, 14, 15, 16, 17], $positions);
    }

    public function testRepeatedImportPreservesEditsDatesAndEvenDeletionOfEveryDemoRecord(): void
    {
        $container = self::getContainer();
        $demo = $container->get(BlogDemo::class);
        $blog = $container->get(BlogRepository::class);
        $writer = $container->get(WriteBlog::class);
        $demo->load();
        $post = $blog->posts(null, 'en', null, 0, 1)[0];
        $row = $blog->postTranslations($post->id)[0];
        $blog->savePost($post, [new PostTranslation($row->id, $post->id, $row->locale, 'Operator title', $row->slug, '', 'Operator body.')]);
        self::assertFalse($demo->load());
        self::assertSame('Operator title', $blog->postTranslations($post->id)[0]->title);
        self::assertEquals($post->publishedAt, $blog->post($post->id)?->publishedAt);
        self::assertNull($container->get(TokenStorageInterface::class)->getToken(), 'System cleanup has no signed-in operator.');
        self::assertFalse($post->trashed, 'Owned demo content can be removed without moving it to Trash first.');

        foreach ($blog->posts(null, null, null, 0, 100) as $item) {
            $writer->removeOwned($item->id);
        }

        foreach ($blog->terms() as $term) {
            $current = $container->get(ReadTaxonomy::class)->admin('categories', $term->id);
            $taxonomy = $container->get(WriteTaxonomy::class);
            $taxonomy->trash('categories', $term->id, true, ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
            $current = $container->get(ReadTaxonomy::class)->admin('categories', $term->id);
            $taxonomy->delete('categories', $term->id, ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
        }
        self::assertFalse($demo->load());
        self::assertSame(0, $blog->countPosts(null, null, null));
        self::assertSame([], $blog->terms());
    }

    public function testOnlyReadyKeyedFixtureMediaAreLinkedAndSomePostsKeepThePlaceholder(): void
    {
        $container = self::getContainer();
        $entities = $container->get(EntityManagerInterface::class);
        $fixture = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $fixture->key = 'demo-blog-news';
        $fixture->markReady();
        $upload = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('b', 64));
        $upload->markReady();
        $entities->persist($fixture);
        $entities->persist($upload);
        $entities->flush();
        $container->get(BlogDemo::class)->load();
        $images = array_map(static fn ($post): ?string => $post->teaserMediaId, $container->get(BlogRepository::class)->posts(null, null, null, 0, 100));
        self::assertContains($fixture->id, $images);
        self::assertContains(null, $images);
        self::assertNotContains($upload->id, $images);
    }

    public function testSlugCollisionRollsBackTheEntireImportWithoutChangingOperatorContent(): void
    {
        $container = self::getContainer();
        $id = $container->get(WriteTaxonomy::class)->save('categories', null, ['translations' => [['locale' => 'en', 'name' => 'Operator guides', 'slug' => 'guides']]]);

        try {
            $container->get(BlogDemo::class)->load();
            self::fail('The conflicting demo must not be imported.');
        } catch (\RuntimeException $error) {
            self::assertSame('A demo slug is already in use; no demo data was imported.', $error->getMessage());
        }
        // A failed ORM transaction closes its manager; inspect the committed state through its DBAL connection.
        $connection = $container->get(EntityManagerInterface::class)->getConnection();
        self::assertSame(0, (int) $connection->fetchOne('SELECT COUNT(*) FROM blog_post'));
        self::assertSame(1, (int) $connection->fetchOne('SELECT COUNT(*) FROM blog_term'));
        self::assertSame('Operator guides', $connection->fetchOne('SELECT name FROM blog_term_translation WHERE term_id = ?', [$id]));
        self::assertSame([Term::INITIALIZED], $connection->fetchFirstColumn('SELECT id FROM fixture_load'));
    }

    public function testManagedRouteCollisionFailsTheCommandAndRollsBackOnlyThePlacementPhase(): void
    {
        $kernel = self::bootKernel();
        $container = self::getContainer();
        $container->set(DemoBackup::class, $backup = new RecordingDemoBackup());
        $pages = $container->get(PageStore::class);
        $trees = $container->get(Trees::class);
        $routes = $container->get(PageRoutes::class);
        $db = $container->get(EntityManagerInterface::class)->getConnection();
        $contentId = $container->get(WriteBlog::class)->save(null, ['status' => 'draft', 'translations' => [['locale' => 'en', 'title' => 'Operator route', 'slug' => 'operator-distinct-content-slug', 'excerpt' => 'Existing excerpt', 'bodyMarkdown' => 'Existing operator body.']]]);
        $page = $pages->get($this->fixtureContentPage($contentId));
        self::assertInstanceOf(ManagedPage::class, $page);
        $pages->run(fn () => $trees->run(NavigationEntry::TREE, function () use ($pages, $page): void {
            $pages->fence();
            $pages->save(new ManagedPage($page->id, $page->ownerId, $page->kind, $page->labels, ['en' => ['slug' => 'an-open-reading-hour', 'automatic' => false]], $page->contentId));
        }));
        $beforePages = $pages->all();
        $beforeTree = $trees->nodes(NavigationEntry::TREE);
        $beforeRevision = $container->get(NavigationStore::class)->revision();
        $beforePublic = $routes->paths(true);
        $beforeTerms = (int) $db->fetchOne('SELECT COUNT(*) FROM blog_term');
        $application = new Application($kernel);
        $application->setAutoExit(false);
        $application->setCatchExceptions(true);
        $tester = new ApplicationTester($application);
        $exit = $tester->run(['command' => 'app:fixtures', 'set' => 'demo', '--force' => true], ['interactive' => false]);
        $projectionFailure = null;
        $afterPublic = null;

        try {
            $afterPublic = $routes->paths(true);
        } catch (Rejected $error) {
            $projectionFailure = $error->violations;
        }
        self::assertSame(1, $exit, json_encode(['projectionFailure' => $projectionFailure], JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('Blog demo imported.', $tester->getDisplay());
        self::assertSame(1, $backup->calls);
        self::assertNull($projectionFailure);
        self::assertSame($beforePublic, $afterPublic);
        self::assertEquals($beforePages, $pages->all());
        self::assertEquals($beforeTree, $trees->nodes(NavigationEntry::TREE));
        self::assertSame($beforeRevision, $container->get(NavigationStore::class)->revision());
        self::assertSame(27, (int) $db->fetchOne('SELECT COUNT(*) FROM blog_post'), 'The earlier content phase remains committed.');
        self::assertGreaterThan($beforeTerms, (int) $db->fetchOne('SELECT COUNT(*) FROM blog_term'));
        self::assertSame('operator-distinct-content-slug', $db->fetchOne('SELECT slug FROM blog_post_translation WHERE post_id = ? AND locale = ?', [$contentId, 'en']));
        self::assertSame('Existing operator body.', $db->fetchOne('SELECT body_markdown FROM blog_post_translation WHERE post_id = ? AND locale = ?', [$contentId, 'en']));
        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM fixture_load WHERE id = ?', [BlogDemo::RECEIPT]));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM fixture_load WHERE id = ?', ['demo-pages-v1']));
        self::assertSame(0, $tester->run(['command' => 'app:fixtures', 'set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertStringContainsString('already imported; operator changes preserved', $tester->getDisplay());
        self::assertSame(27, (int) $db->fetchOne('SELECT COUNT(*) FROM blog_post'));
        self::assertEquals($beforePages, $pages->all(), 'The existing one-shot import does not retry placements.');
    }
}
