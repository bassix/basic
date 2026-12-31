<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Application\ListingTags;
use App\Core\Site\Application\NavigationCategoryTargets;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadNavigation;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

#[Group('critical')]
final class ReadPagesListingTest extends TestCase
{
    #[TestWith(['blog', 1, 20])]
    #[TestWith(['blog', 51, 1])]
    #[TestWith(['blog/tag/topic', 1, 20])]
    #[TestWith(['blog/tag/topic', 51, 1])]
    #[TestWith(['feed', 1, 20])]
    #[TestWith(['blog', 52, 0])]
    public function testOnlyTheSelectedPageProjectsPublishedContent(string $path, int $number, int $reads): void
    {
        $pages = $nodes = $entries = $dates = $assignments = $ids = [];

        // The parent has the maximum 1,000 members; the included child takes the union beyond that cap.
        for ($i = 0; $i < 1003; ++$i) {
            $id = self::id($i + 1);
            $ids[] = $id;
            $pages[$id] = new ManagedPage($id, $id, 'page', ['en' => 'Post'], ['en' => ['slug' => 'post-' . $i, 'automatic' => false]], $id);
            $nodes[] = new TreePosition($id, self::id($i < 1000 ? 2000 : 2001), $i);
            $entries[] = new NavigationEntry($id, ['en' => 'Post'], 'managed', $id);
            $dates[$id] = new \DateTimeImmutable('2020-01-01T00:00:00Z');
            $assignments[$id] = [['id' => self::id(3000), 'name' => 'Topic', 'slug' => 'topic']];
        }
        // Equal instants with different offsets still use descending content IDs.
        $dates[$ids[1000]] = new \DateTimeImmutable('2021-01-01T00:00:00Z');
        $dates[$ids[1001]] = new \DateTimeImmutable('2021-01-01T01:00:00+01:00');
        $dates[$ids[1002]] = new \DateTimeImmutable('2020-12-31T19:00:00-05:00');
        $dates[$ids[2]] = null; // An undated Page retains its existing position ahead of dated posts.

        foreach ([2000 => ['blog', array_slice($ids, 0, 1000)], 2001 => ['child', array_slice($ids, 1000)]] as $key => [$slug, $members]) {
            $id = self::id($key);
            $pages[$id] = new ManagedPage($id, $id, 'listing', ['en' => 'Listing'], ['en' => ['slug' => $slug, 'automatic' => false]], null, $members, published: true);
            $nodes[] = new TreePosition($id, 2000 === $key ? null : self::id(2000), 0);
            $entries[] = new NavigationEntry($id, ['en' => 'Listing'], 'managed', $id);
        }
        $store = self::createStub(PageStore::class);
        $store->method('all')->willReturn(array_values($pages));
        $store->method('get')->willReturnCallback(static fn (string $id): ?ManagedPage => $pages[$id] ?? null);
        $tree = self::createStub(TreeStore::class);
        $tree->method('nodes')->willReturn($nodes);
        $tree->method('subtree')->willReturn(array_values(array_filter($nodes, static fn (TreePosition $node): bool => $node->id === self::id(2001) || $node->parentId === self::id(2001))));
        $trees = new Trees($tree);
        $rootStore = self::createStub(TreeRootStore::class);
        $rootStore->method('roots')->willReturn([new TreeRoot('nav:main', NavigationRoots::CONSUMER, NavigationRoots::PURPOSE, ['en' => 'Main'])]);
        $roots = new NavigationRoots($rootStore, $trees);
        $navigation = self::createStub(NavigationStore::class);
        $navigation->method('entries')->willReturn($entries);
        $content = $this->createMock(PageContent::class);
        // Draft and unavailable-language canaries have no public route, even with newer metadata.
        $content->method('available')->willReturnCallback(static fn (string $id): array => in_array($id, [$ids[0], $ids[1]], true) ? [] : ['en']);
        $content->method('tags')->willReturn(['en' => $assignments]);
        $content->expects(self::once())->method('publicationDates')->with(array_slice($ids, 2))->willReturn($dates);
        $expected = [$ids[2], ...array_reverse(array_slice($ids, 3))];
        $selected = array_slice($expected, ($number - 1) * 20, 20);
        $projected = [];
        $content->expects(self::exactly($reads))->method('published')->willReturnCallback(static function (string $id, string $locale, bool $body) use (&$projected, $selected): array {
            self::assertContains($id, $selected);
            self::assertSame('en', $locale);
            self::assertFalse($body);
            $projected[] = $id;

            return ['id' => $id, 'title' => 'Post', 'excerpt' => '', 'publishedAt' => '2020-01-01T00:00:00Z'];
        });
        $routes = new PageRoutes($store, $roots, $navigation, $trees, $content);
        $reader = new ReadPages($store, $routes, new ReadNavigation($navigation, $trees, self::createStub(NavigationCategoryTargets::class), self::createStub(SiteRepository::class), $roots, $routes), $content, $roots, $trees, 'https://example.org', new ListingTags($store, $routes, $content, new SiteLanguages()));

        if (0 === $reads) {
            $this->expectException(NotFoundHttpException::class);
        }
        $result = 'feed' === $path ? $reader->feed('en') : $reader->resolve('en', $path, $number);
        self::assertSame($selected, $projected);
        self::assertCount($reads, $result['items']);

        if ('feed' !== $path) {
            self::assertSame(1001, $result['total']);
            self::assertSame(51, $result['pages']);
            self::assertSame($selected, array_column($result['items'], 'id'));
        }
    }

    private static function id(int $id): string
    {
        return sprintf('019abaaa-0000-7000-8000-%012d', $id);
    }
}
