<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class BlogApiTest extends ApiTestCase
{
    use StaffAccounts;
    use \App\Tests\Support\ManagedPageFixtures;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEditorialPublicationPlacesThePostWithoutStructureAccess(): void
    {
        $editor = $this->editor();
        self::assertSame(403, $editor->request('GET', '/api/admin/pages')->getStatusCode());
        // Bypass send(), which explicitly creates a managed page for other read contracts.
        $created = $editor->request('POST', '/api/admin/blog/posts', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => $this->post('editor-publication'),
        ]);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $public = $this->client();
        $listing = '/api/pages/en/blog';
        $detail = $listing . '/editor-publication';
        self::assertSame(0, $public->request('GET', $listing)->toArray()['total']);
        self::assertSame(404, $public->request('GET', $detail)->getStatusCode());

        $published = $this->send($editor, 'POST', '/api/admin/blog/posts/' . $created->toArray()['id'] . '/publish');
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        self::assertSame('/en/blog/editor-publication', $published->toArray()['paths']['en']);
        $items = $public->request('GET', $listing)->toArray()['items'];
        self::assertSame(
            [['/en/blog/editor-publication'], 200],
            [array_column($items, 'path'), $public->request('GET', $detail)->getStatusCode()],
        );
        self::assertSame(403, $editor->request('GET', '/api/admin/pages')->getStatusCode());
    }

    public function testPublicationExtendsTheExplicitDemoSelection(): void
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::assertTrue(self::getContainer()->get(\App\Core\Fixtures\BlogDemo::class)->load());
        $editor = $this->editor();
        $members = $this->fixtureListing()->members;
        self::assertCount(26, $members);
        $id = $this->draft($editor, 'after-demo', true);
        $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->toArray();
        $after = $this->fixtureListing()->members;
        self::assertCount(27, $after);
        self::assertSame($members, array_slice($after, 0, 26));
        $public = $this->client();
        self::assertContains('/en/blog/after-demo', array_column($public->request('GET', '/api/pages/en/blog')->toArray()['items'], 'path'));
        self::assertSame(200, $public->request('GET', '/api/pages/en/blog/after-demo')->getStatusCode());
    }

    public function testLanguageScheduleReservesThePageBeforePublication(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'future-post');
        $url = '/api/admin/content/' . $id;
        $state = $url . '/languages/en/state';
        $scheduled = $this->send($editor, 'POST', $state, ['to' => 'scheduled', 'publishAt' => '2099-01-01T10:00:00Z']);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        self::assertCount(1, $editor->request('GET', $url)->toArray()['placements']);
        self::assertSame(404, $this->client()->request('GET', '/api/pages/en/blog/future-post')->getStatusCode());
        $published = $this->send($editor, 'POST', $state, ['to' => 'published'])->toArray();
        self::assertSame('/en/blog/future-post', array_column($published['languages'], 'publicPath', 'locale')['en']);
        self::assertCount(1, $this->fixtureListing()->members);
    }

    public function testRepublishAddsOnlyTheMissingLanguageAndPurgeRemovesTheMember(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'later', true);
        $url = '/api/admin/blog/posts/' . $id;
        $published = $this->send($editor, 'POST', $url . '/publish')->toArray();
        $members = $this->fixtureListing()->members;
        $body = [...$this->post('later'), 'version' => $published['version'], 'status' => 'published', 'publishedAt' => $published['publishedAt']];
        self::assertSame(200, $this->send($editor, 'PUT', $url, $body)->getStatusCode());
        $again = $this->send($editor, 'POST', $url . '/publish')->toArray();
        self::assertSame('/de/blog/later', $again['paths']['de']);
        $history = [$this->fixtureListing()->members];
        $trashed = $this->send($editor, 'POST', $url . '/trash', ['version' => $again['version']])->toArray();
        $history[] = $this->fixtureListing()->members;
        $restored = $this->send($editor, 'POST', $url . '/restore', ['version' => $trashed['version']])->toArray();
        $history[] = $this->fixtureListing()->members;
        self::assertSame(200, $this->send($editor, 'POST', $url . '/trash', ['version' => $restored['version']])->getStatusCode());
        self::assertSame([$members, $members, $members], $history);
        self::assertSame(204, $this->send($editor, 'DELETE', $url)->getStatusCode());
        self::assertSame([], $this->fixtureListing()->members);
    }

    public function testStaleStructureEditCannotOverwriteTwoPublications(): void
    {
        $admin = $this->editor(Profile::Admin);
        $editor = $this->editor();
        $first = $this->draft($editor, 'first');
        $second = $this->draft($editor, 'second');
        $listing = $this->fixtureListing();
        $before = $admin->request('GET', '/api/admin/pages')->toArray();

        foreach ([$first, $second] as $id) {
            self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->getStatusCode());
        }
        $stale = $this->send($admin, 'PUT', '/api/admin/pages/' . $listing->ownerId, [
            'revision' => $before['revision'], 'routesRevision' => $before['routesRevision'], 'kind' => 'listing', 'labels' => $listing->labels,
            'visible'  => true, 'newTab' => false, 'page' => ['id' => $listing->id, 'version' => $listing->version, 'slugs' => $listing->slugs, 'members' => [], 'published' => false],
        ]);
        self::assertSame(409, $stale->getStatusCode(), $stale->getContent(false));
        self::assertCount(2, $this->fixtureListing()->members);
        self::assertSame(2, $this->client()->request('GET', '/api/pages/en/blog')->toArray()['total']);
    }

    #[TestWith([true, false])]
    #[TestWith([false, false])]
    #[TestWith([true, true])]
    #[TestWith([false, true])]
    public function testSavingAfterAnAdministratorRemovesThePageLeavesThePostUnplaced(bool $keepListing, bool $correctDate): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'removed');
        $url = '/api/admin/blog/posts/' . $id;
        $live = $this->send($editor, 'POST', $url . '/publish')->toArray();
        $this->removePlacement($this->editor(Profile::Admin), $id);

        if (!$keepListing) {
            self::db()->delete('managed_page', ['id' => $this->fixtureListing()->id]);
        }
        $body = [...$this->post('removed'), 'version' => $live['version'], 'status' => 'published', 'publishedAt' => $live['publishedAt']];

        if ($correctDate) {
            $body['publishedAt'] = new \DateTimeImmutable($live['publishedAt'])->modify('-1 day')->format(DATE_ATOM);
        }
        $body['translations'][0]['title'] = 'Corrected';
        $saved = $this->send($editor, 'PUT', $url, $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $stored = $editor->request('GET', $url)->toArray();
        self::assertSame(strtotime($body['publishedAt']), strtotime($stored['publishedAt']));
        self::assertSame('Corrected', array_column($stored['translations'], 'title', 'locale')['en']);
        self::assertSame([], $editor->request('GET', '/api/admin/content/' . $id)->toArray()['placements']);
        self::assertSame(404, $this->client()->request('GET', '/api/pages/en/blog/removed')->getStatusCode());

        if ($keepListing) {
            self::assertSame([], $this->fixtureListing()->members);
            self::assertSame(0, $this->client()->request('GET', '/api/pages/en/blog')->toArray()['total']);
        }
    }

    public function testSavingALiveTitleKeepsItsPublicAddressAndCannotChooseAListing(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'original');
        $url = '/api/admin/blog/posts/' . $id;
        $live = $this->send($editor, 'POST', $url . '/publish')->toArray();
        $body = [...$this->post('changed'), 'version' => $live['version'], 'status' => 'published', 'publishedAt' => $live['publishedAt']];
        $body['translations'][0]['title'] = 'Corrected';
        $refused = $this->send($editor, 'PUT', $url, [...$body, 'listingId' => $this->fixtureListing()->id]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('listingId', $refused->toArray(false)['violations'][0]['field']);
        self::assertSame(200, $this->send($editor, 'PUT', $url, $body)->getStatusCode());
        $public = $this->client();
        self::assertSame('Corrected', $public->request('GET', '/api/pages/en/blog/original')->toArray()['name']);
        self::assertSame(404, $public->request('GET', '/api/pages/en/blog/changed')->getStatusCode());
    }

    public function testSecondLanguagePlacesThePostOnlyOnItsOwnPublishAction(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'later', true);
        $url = '/api/admin/blog/posts/' . $id;
        $content = '/api/admin/content/' . $id;
        $this->send($editor, 'POST', $content . '/languages/en/state', ['to' => 'published'])->toArray();
        $this->removePlacement($this->editor(Profile::Admin), $id);
        $body = [...$this->post('later'), 'version' => $editor->request('GET', $url)->toArray()['version'], 'status' => 'published'];
        $saved = $this->send($editor, 'PUT', $url, $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame([], $editor->request('GET', $content)->toArray()['placements']);
        $public = $this->client();
        self::assertSame(404, $public->request('GET', '/api/pages/de/blog/later')->getStatusCode());
        $this->send($editor, 'POST', $content . '/languages/de/state', ['to' => 'draft'])->toArray();
        self::assertSame([], $editor->request('GET', $content)->toArray()['placements']);
        $this->send($editor, 'POST', $content . '/languages/de/state', ['to' => 'published'])->toArray();
        self::assertCount(1, $this->fixtureListing()->members);
        self::assertSame(200, $public->request('GET', '/api/pages/de/blog/later')->getStatusCode());
    }

    public function testMissingListingRefusesPublicationAndLeavesDraft(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'orphan');
        self::db()->delete('managed_page', ['id' => $this->fixtureListing()->id]);
        $url = '/api/admin/blog/posts/' . $id;
        $refused = $this->send($editor, 'POST', $url . '/publish');
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('listingId', $refused->toArray(false)['violations'][0]['field']);
        self::assertSame('draft', $editor->request('GET', $url)->toArray()['status']);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    #[TestWith([false, 'nav:footer'])]
    public function testEditorSeesTheMenuNameAndCanChooseEvenAClosedListing(bool $open, string $root = 'nav:main'): void
    {
        $admin = $this->editor(Profile::Admin);
        $state = $admin->request('GET', '/api/admin/pages?root=' . $root)->toArray();
        $this->send($admin, 'POST', '/api/admin/pages?root=' . $root, ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'listing', 'labels' => ['en' => 'Stories'], 'visible' => true, 'newTab' => false, 'page' => ['slugs' => ['en' => ['slug' => 'stories', 'automatic' => false]], 'listing' => 'blog', 'published' => $open, 'members' => []]])->toArray();
        $editor = $this->editor();
        $id = $this->draft($editor, 'chosen', true);
        $url = '/api/admin/content/' . $id;
        $choices = $editor->request('GET', $url)->toArray()['blogListings'];
        self::assertCount(2, $choices);
        self::assertSame($this->fixtureListing()->id, $choices[0]['id']);
        $result = $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish', ['listingId' => $choices[1]['id']])->toArray();
        self::assertSame([], $this->fixtureListing()->members);
        self::assertSame($open ? '/en/stories/chosen' : null, $result['paths']['en'] ?? null);
        $after = $editor->request('GET', $url)->toArray()['blogListings'];
        self::assertSame($open, array_column($after, 'published', 'id')[$choices[1]['id']]);
        self::assertSame('Stories', $choices[1]['labels']['en']);
        $move = $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish', ['listingId' => $choices[0]['id']]);

        if ($open) {
            self::assertSame(422, $move->getStatusCode());
            self::assertSame(['field' => 'listingId', 'code' => 'immutable'], $move->toArray(false)['violations'][0]);
        } else {
            self::assertCount(2, $after);
            self::assertSame('/en/blog/chosen', $move->toArray()['paths']['en']);
            self::assertCount(1, $this->fixtureListing()->members);
            self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM managed_page WHERE content_id = ?', [$id]));
        }
        self::assertSame($open ? 200 : 404, $this->client()->request('GET', '/api/pages/en/stories/chosen')->getStatusCode());
        $post = '/api/admin/blog/posts/' . $id;
        $this->send($editor, 'POST', $post . '/withdraw')->toArray();
        $retry = $this->send($editor, 'POST', $post . '/publish', ['listingId' => $choices[$open ? 0 : 1]['id']]);
        self::assertSame(422, $retry->getStatusCode());
        self::assertSame('immutable', $retry->toArray(false)['violations'][0]['code']);
        self::assertSame('draft', $editor->request('GET', $post)->toArray()['status']);
    }

    #[TestWith(['blog'])]
    #[TestWith(['news'])]
    public function testHiddenSeedDoesNotWinAgainstAnOpenListing(string $type): void
    {
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        $admin = $this->editor(Profile::Admin);
        $editor = $this->editor();
        self::assertSame(1, self::db()->update('navigation_entry', ['visible' => false], ['target_type' => 'page', 'target_value' => ''], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]));
        $seed = $this->fixtureListing();
        self::db()->update('managed_page', ['published' => false], ['id' => $seed->id], ['published' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::db()->update('navigation_entry', ['visible' => false], ['id' => $seed->ownerId], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $state = $admin->request('GET', '/api/admin/pages')->toArray();
        $this->send($admin, 'POST', '/api/admin/pages', ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'listing', 'labels' => ['en' => 'Insights'], 'visible' => true, 'newTab' => false, 'page' => ['slugs' => ['en' => ['slug' => 'insights', 'automatic' => false]], 'listing' => $type, 'published' => true, 'members' => []]])->toArray();
        $id = $this->draft($editor, 'one', true);
        $choices = $editor->request('GET', '/api/admin/content/' . $id)->toArray()['blogListings'];
        self::assertSame([['en' => 'Insights'], null], array_column($choices, 'labels'));
        self::assertSame($seed->id, $choices[1]['id']);
        self::assertSame('/en/insights/one', $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->toArray()['paths']['en']);
        self::assertSame(1, $editor->request('GET', '/api/pages/en/insights')->toArray()['total']);
        $two = $this->draft($editor, 'two', true);
        $url = '/api/admin/content/' . $two;
        self::db()->update('managed_page', ['published' => true], ['id' => $seed->id], ['published' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame($choices[0]['id'], $editor->request('GET', $url)->toArray()['blogListings'][0]['id'], 'A hidden open seed follows visible listings.');
        self::db()->update('navigation_entry', ['visible' => true], ['id' => $seed->ownerId], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame($seed->id, $editor->request('GET', $url)->toArray()['blogListings'][0]['id'], 'The first visible Blog in Structure wins.');
        self::db()->update('managed_page', ['listing' => 'news'], ['id' => $seed->id]);
        self::assertSame('blog' === $type ? $choices[0]['id'] : $seed->id, $editor->request('GET', $url)->toArray()['blogListings'][0]['id']);
        self::db()->delete('managed_page', ['id' => $seed->id]);
        self::db()->update('blog_post', ['status' => 'published', 'published_at' => '2020-01-01 10:00:00'], ['id' => $two]);
        self::assertSame('/en/insights/two', $this->send($editor, 'POST', '/api/admin/blog/posts/' . $two . '/publish', ['placementOnly' => true])->toArray()['paths']['en']);
    }

    public function testOnlyNewAddressesAreCheckedAndNoOtherPageIsNamed(): void
    {
        $editor = $this->editor();
        $seed = $this->fixtureListing();
        $hidden = $this->fixtureContentPage($this->draft($editor, 'hidden', true));
        $page = self::getContainer()->get(\App\Core\Site\Application\PageStore::class)->get($hidden);
        self::assertNotNull($page);
        self::db()->update('navigation_entry', ['visible' => false], ['id' => $page->ownerId], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $trees = self::getContainer()->get(\App\Core\Shared\Application\Trees::class);
        $trees->run('nav:main', fn () => $trees->moveSubtree('nav:main', $page->ownerId, null));
        self::db()->update('managed_page', ['slugs' => json_encode(['en' => ['slug' => 'my-account', 'automatic' => false]], JSON_THROW_ON_ERROR)], ['id' => $hidden]);
        $id = $this->draft($editor, 'unrelated', true);
        self::assertSame('/en/blog/unrelated', $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->toArray()['paths']['en']);
        $slugs = $seed->slugs;
        $slugs['en']['slug'] = 'mein-konto';
        self::db()->update('managed_page', ['slugs' => json_encode($slugs, JSON_THROW_ON_ERROR)], ['id' => $seed->id]);
        $id = $this->draft($editor, 'refused', true);
        $url = '/api/admin/blog/posts/' . $id;
        $response = $this->send($editor, 'POST', $url . '/publish');
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'slug', 'code' => 'invalid']], $response->toArray(false)['violations']);

        foreach ([$hidden, $seed->id, 'my-account', 'mein-konto'] as $private) {
            self::assertStringNotContainsString($private, $response->getContent(false));
        }
        self::assertSame('draft', $editor->request('GET', $url)->toArray()['status']);
    }

    #[TestWith(['nav:main'])]
    #[TestWith(['nav:footer'])]
    public function testStructureOwnsTheOnlyPostPage(string $root): void
    {
        $admin = $this->editor(Profile::Admin);
        $url = '/api/admin/pages?root=' . $root;
        $state = $admin->request('GET', $url)->toArray();
        $result = $this->send($admin, 'POST', $url, ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'page', 'labels' => ['en' => 'Own place'], 'visible' => true, 'newTab' => false, 'page' => ['slugs' => ['en' => ['slug' => 'own-place', 'automatic' => false]]], 'content' => [...$this->post('own-place'), 'kind' => 'post', 'status' => 'published', 'publishedAt' => '2020-01-01T10:00:00Z']]);
        self::assertLessThan(300, $result->getStatusCode(), $result->getContent(false));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM managed_page WHERE content_id IS NOT NULL'));
        self::assertSame(200, $admin->request('GET', '/api/pages/en/own-place')->getStatusCode());
        self::assertSame([], $this->fixtureListing()->members);
    }

    public function testOlderScheduleWithoutPlacementGetsOneWhenDue(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'due', true);
        $this->send($editor, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => '2099-01-01T10:00:00Z'])->toArray();
        self::db()->update('managed_page', ['content_id' => null], ['content_id' => $id]);
        self::db()->update('content_language_state', ['publish_at' => '2020-01-01 10:00:00'], ['content_id' => $id]);
        $scheduler = self::getContainer()->get(\App\Core\Blog\Application\ChangeLanguageState::class);
        self::assertSame(1, $scheduler->promoteDue());
        self::assertSame(0, $scheduler->promoteDue());
        self::assertSame(200, $editor->request('GET', '/api/pages/en/blog/due-2')->getStatusCode());
    }

    public function testFullListingRefusesWithoutSavingThePage(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'overflow', true);
        $members = array_map(static fn (): string => \Symfony\Component\Uid\Uuid::v7()->toRfc4122(), range(1, 1000));
        self::db()->update('managed_page', ['members' => json_encode($members, JSON_THROW_ON_ERROR)], ['id' => $this->fixtureListing()->id]);
        $response = $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish');
        self::assertSame(422, $response->getStatusCode());
        self::assertSame(['field' => 'listingId', 'code' => 'listing_full'], $response->toArray(false)['violations'][0]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM managed_page WHERE content_id = ?', [$id]));
    }

    public function testScheduledCorrectionAndLaterPublicRename(): void
    {
        $editor = $this->editor();
        $body = $this->post('tpyo');
        $draft = $this->send($editor, 'POST', '/api/admin/blog/posts', [...$body, 'listingId' => $this->fixtureListing()->id]);
        self::assertSame(422, $draft->getStatusCode());
        $id = $this->draft($editor, 'tpyo', true);
        $url = '/api/admin/blog/posts/' . $id;
        $state = '/api/admin/content/' . $id . '/languages/en/state';
        $this->send($editor, 'POST', $state, ['to' => 'scheduled', 'publishAt' => '2099-01-01T10:00:00Z'])->toArray();

        foreach (['typo', 'renamed'] as $slug) {
            $body['translations'] = [[...$body['translations'][0], 'title' => ucfirst($slug), 'slug' => $slug]];
            $this->send($editor, 'PUT', $url, [...$body, 'version' => $editor->request('GET', $url)->toArray()['version']])->toArray();
            $this->send($editor, 'POST', $state, ['to' => 'published'])->toArray();
            $page = $editor->request('GET', '/api/pages/en/blog/typo')->toArray();
            self::assertSame(ucfirst($slug), $page['name']);
        }
        self::assertSame(404, $editor->request('GET', '/api/pages/en/blog/tpyo')->getStatusCode());
    }

    public function testTakenPageSlugGetsSuffixAndPlacementOnlyPreservesPublication(): void
    {
        $editor = $this->editor();
        $one = $this->draft($editor, 'first');
        $page = $this->fixtureContentPage($one);
        $slugs = self::getContainer()->get(\App\Core\Site\Application\PageStore::class)->get($page)->slugs ?? [];
        $slugs['en']['slug'] = 'taken';
        self::db()->update('managed_page', ['slugs' => json_encode($slugs, JSON_THROW_ON_ERROR)], ['id' => $page]);
        $id = $this->draft($editor, 'taken');
        $url = '/api/admin/blog/posts/' . $id;
        self::assertSame(409, $this->send($editor, 'POST', $url . '/publish', ['placementOnly' => true])->getStatusCode());
        self::db()->update('blog_post', ['status' => 'published', 'published_at' => '2020-01-01 10:00:00'], ['id' => $id]);
        $before = $editor->request('GET', $url)->toArray();
        self::assertContains($id, array_column($editor->request('GET', '/api/admin/content?kind=post&notPlaced=true')->toArray()['items'], 'id'));
        $result = $this->send($editor, 'POST', $url . '/publish', ['placementOnly' => true])->toArray();
        self::assertSame($before['publishedAt'], $result['publishedAt']);
        self::assertSame($before['version'], $result['version']);
        self::assertSame('/en/blog/taken-2', $result['paths']['en']);
        self::assertCount(2, $this->fixtureListing()->members);
    }

    public function testUnavailableHeadImageSuppressesFallbackWithoutPublishingItsIdentity(): void
    {
        $editor = $this->editor();
        $body = [...$this->post('missing-head'), 'status' => 'published', 'publishedAt' => '2031-03-01T10:00:00Z'];
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode());
        $private = '019a5ba0-0000-7000-8000-000000000099';
        $db = self::getContainer()->get(\Doctrine\DBAL\Connection::class);
        $db->update('content_snapshot', ['teaser_media_id' => $private], ['content_id' => $created->toArray()['id']]);
        $db->update('blog_post', ['teaser_media_id' => $private], ['id' => $created->toArray()['id']]);
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $response = $this->client()->request('GET', '/api/blog/posts/en/missing-head');
        self::assertSame(200, $response->getStatusCode());
        $data = $response->toArray();
        self::assertTrue($data['seo']['hasHeadImage']);
        self::assertNull($data['teaserMediaId']);
        self::assertNull($data['teaserMedia']);
        self::assertStringNotContainsString($private, $response->getContent());
    }

    #[TestWith([null])]
    #[TestWith(['2099-01-01T10:00:00Z'])]
    public function testBlogOffKeepsSharedPagesRoutesAndPermissionsAvailable(?string $until): void
    {
        $editor = $this->editor(Profile::Admin);
        $article = [...$this->post('module-article'), 'visibleUntil' => $until, 'status' => 'published', 'publishedAt' => '2031-03-01T10:00:00Z'];
        $createdArticle = $this->send($editor, 'POST', '/api/admin/blog/posts', $article);
        self::assertSame(201, $createdArticle->getStatusCode());
        $articleId = $createdArticle->toArray()['id'];
        $page = [...$this->post('ordinary-page'), 'kind' => 'page', 'status' => 'published', 'publishedAt' => '2031-03-01T10:00:00Z'];
        $page['newTags'] = ['Retained Page tag'];
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $page);
        self::assertSame(201, $created->getStatusCode());
        $id = $created->toArray()['id'];
        $catalog = self::getContainer()->get(PermissionCatalog::class);
        $actions = [];

        foreach (Profile::cases() as $profile) {
            $actions[$profile->value] = $catalog->actionsFor($profile);
        }
        $public = $this->client();
        $responses = [];
        $paths = ['/api/pages/en/blog', '/api/pages/en/blog/ordinary-page', '/api/pages/en/blog/module-article', '/api/blog/posts', '/api/blog/posts/en/module-article', '/api/blog/feed/en?category=blog', '/api/blog/sitemap', '/api/blog/sitemap.xml'];

        foreach ($paths as $path) {
            $response = $public->request('GET', $path);
            self::assertSame(200, $response->getStatusCode(), $path);
            $responses[$path] = $response->getContent();
        }
        self::getContainer()->get(ModuleStates::class)->save('blog', false);
        self::assertFalse(self::getContainer()->get(ModuleStates::class)->active('blog'));
        $members = $this->fixtureListing()->members;
        self::assertSame(404, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $articleId . '/publish', ['placementOnly' => true])->getStatusCode());
        self::assertSame($members, $this->fixtureListing()->members);

        foreach (Profile::cases() as $profile) {
            self::assertSame($actions[$profile->value], $catalog->actionsFor($profile), $profile->value);
        }

        foreach (['/api/pages/en/blog', '/api/pages/en/blog/module-article', '/api/blog/posts', '/api/blog/posts/en/module-article', '/api/blog/feed/en?category=blog'] as $path) {
            self::assertSame(404, $public->request('GET', $path)->getStatusCode(), $path);
        }
        self::assertSame(200, $public->request('GET', '/api/pages/en/blog/ordinary-page')->getStatusCode());

        foreach (['/api/blog/sitemap', '/api/blog/sitemap.xml'] as $path) {
            self::assertStringNotContainsString('module-article', $public->request('GET', $path)->getContent(), $path);
        }
        self::assertSame(404, $editor->request('GET', '/api/admin/blog/posts/' . $articleId)->getStatusCode());
        self::assertSame(404, $this->send($editor, 'POST', '/api/admin/blog/posts', $article)->getStatusCode());
        self::assertNotContains($articleId, array_column($editor->request('GET', '/api/admin/blog/posts')->toArray()['items'], 'id'));
        self::assertNotContains($articleId, array_column($editor->request('GET', '/api/admin/content')->toArray()['items'], 'id'));

        foreach (['/api/admin/blog/posts', '/api/admin/blog/posts/' . $id, '/api/admin/pages', '/api/admin/content', '/api/admin/content/' . $id] as $path) {
            self::assertSame(200, $editor->request('GET', $path)->getStatusCode(), $path);
        }
        $retained = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray();
        self::assertNotEmpty($retained['tagIds']);
        unset($page['newTags'], $page['categoryIds']);
        $page['version'] = 1;
        $before = $this->snapshot();
        self::assertSame(404, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, [...$page, 'newTags' => ['Hidden Blog tag']])->getStatusCode());
        self::assertSame($before, $this->snapshot(), 'A Page cannot create Blog taxonomy while Blog is off.');
        $page['translations'][0]['title'] = 'Page edited while Blog is off';
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $page)->getStatusCode());
        $saved = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray();
        self::assertSame($retained['tagIds'], $saved['tagIds']);
        self::assertSame($retained['categoryIds'], $saved['categoryIds']);
        self::assertSame('Page edited while Blog is off', array_column($saved['translations'], 'title', 'locale')['en']);
    }

    public function testDraftPublishWithdrawAndDeleteWithSafePublicProjections(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $body['translations'][0]['teaserCaption'] = 'Caption without a picture';
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        self::assertStringContainsString('no-store', $created->getHeaders()['cache-control'][0]);
        $id = $created->toArray()['id'];
        self::assertSame([Term::DEFAULT_ID], $created->toArray()['categoryIds']);
        self::assertSame(0, $this->client()->request('GET', '/api/blog/posts')->toArray()['total']);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/en/hello')->getStatusCode());
        self::assertCount(7, $this->client()->request('GET', '/api/blog/sitemap')->toArray()['items'], 'Only the explicitly created empty listing is discoverable; draft content is hidden.');

        $body['version'] = $created->toArray()['version'];
        $body['status'] = 'published';
        $body['publishedAt'] = '2031-03-04T10:00:00Z';
        $updated = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body);
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent(false));
        $public = $this->client()->request('GET', '/api/blog/posts/en/hello');
        self::assertSame(200, $public->getStatusCode(), $public->getContent(false));
        $data = $public->toArray();
        self::assertSame('post', $data['kind']);
        $keys = array_keys($data);
        sort($keys);
        self::assertSame(['alternates', 'bodyHtml', 'categoryIds', 'excerpt', 'id', 'kind', 'locale', 'publishedAt', 'seo', 'slug', 'tagIds', 'tags', 'teaserCaption', 'teaserMedia', 'teaserMediaId', 'title'], $keys, 'The public post must expose exactly the listed fields.');
        self::assertNull($data['teaserCaption'], 'A post without a lead picture must not expose its saved caption.');
        self::assertSame('Hello', $data['seo']['title']);
        self::assertSame('Excerpt', $data['seo']['description']);
        self::assertCount(2, $data['alternates']);
        self::assertStringContainsString('<h2>Heading</h2>', $data['bodyHtml']);
        self::assertStringContainsString('<table>', $data['bodyHtml']);

        foreach (['<script', 'onerror=', 'javascript:'] as $unsafe) {
            self::assertStringNotContainsString($unsafe, $data['bodyHtml']);
        }
        self::assertArrayNotHasKey('bodyMarkdown', $data);
        self::assertArrayNotHasKey('status', $data);
        self::assertArrayNotHasKey('version', $data);
        self::assertStringContainsString('max-age=60', $public->getHeaders()['cache-control'][0]);
        self::assertArrayHasKey('etag', $public->getHeaders());
        self::assertSame(304, $this->client()->request('GET', '/api/blog/posts/en/hello', ['headers' => ['If-None-Match' => $public->getHeaders()['etag'][0]]])->getStatusCode());
        self::assertCount(9, $this->client()->request('GET', '/api/blog/sitemap')->toArray()['items']);
        self::assertSame(1, $this->client()->request('GET', '/api/blog/categories')->toArray()['items'][0]['count']);

        foreach (['posts', 'categories', 'terms/category', 'sitemap'] as $path) {
            $response = $this->client()->request('GET', '/api/blog/' . $path);
            self::assertSame(200, $response->getStatusCode());
            self::assertStringContainsString('public', $response->getHeaders()['cache-control'][0]);
            self::assertStringContainsString('max-age=60', $response->getHeaders()['cache-control'][0]);
            self::assertSame(304, $this->client()->request('GET', '/api/blog/' . $path, ['headers' => ['If-None-Match' => $response->getHeaders()['etag'][0]]])->getStatusCode());
        }

        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/withdraw')->getStatusCode());
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/de/hallo')->getStatusCode());
        self::assertSame(0, $this->client()->request('GET', '/api/blog/categories')->toArray()['items'][0]['count']);
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->getStatusCode());
        self::assertSame(200, $this->client()->request('GET', '/api/blog/posts/en/hello')->getStatusCode());
        $version = $editor->request('GET', '/api/admin/blog/posts/' . $id)->toArray()['version'];
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/trash', ['version' => $version])->getStatusCode());
        self::assertSame(204, $this->send($editor, 'DELETE', '/api/admin/blog/posts/' . $id)->getStatusCode());
        self::assertSame(0, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_translation'));
        self::assertSame(0, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_category'));
    }

    public function testDisabledLanguagesNeverLeakIntoThePublicApiSitemapOrAlternates(): void
    {
        try {
            $editor = $this->editor();
            $body = $this->post();
            $body['status'] = 'published';
            $body['publishedAt'] = '2031-03-04T10:00:00Z';
            $body['translations'][] = ['locale' => 'pl', 'title' => 'Witaj', 'slug' => 'witaj', 'excerpt' => 'Wyciag', 'bodyMarkdown' => 'Tekst'];
            $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
            self::assertSame(201, $created->getStatusCode(), $created->getContent(false));

            $_SERVER['APP_LOCALES'] = '["en","de","fr","it","nl"]';
            self::assertSame(200, $this->client()->request('GET', '/api/blog/posts/en/hello')->getStatusCode());
            self::assertEqualsCanonicalizing(['en', 'de'], array_column($this->client()->request('GET', '/api/blog/posts/en/hello')->toArray()['alternates'], 'locale'));
            self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/pl/witaj')->getStatusCode());
            self::assertSame(404, $this->client()->request('GET', '/api/blog/posts?locale=pl')->getStatusCode());
            self::assertStringNotContainsString('/pl/', $this->client()->request('GET', '/api/blog/sitemap')->getContent());
            // The editors keep every stored translation after a fresh boot.
            $editor = $this->editor();
            self::assertContains('pl', array_column($this->send($editor, 'GET', '/api/admin/blog/posts/' . $created->toArray()['id'])->toArray()['translations'], 'locale'));
        } finally {
            unset($_SERVER['APP_LOCALES']);
        }
    }

    public function testPaginationLocalizedCategoryFiltersAndScheduledPosts(): void
    {
        $editor = $this->editor();
        $category = $this->send($editor, 'POST', '/api/admin/blog/categories', ['sortOrder' => 2, 'translations' => [['locale' => 'en', 'name' => 'Guides', 'slug' => 'guides']]])->toArray()['id'];

        for ($i = 0; $i < 12; ++$i) {
            $body = $this->post('post-' . $i);
            $body['status'] = 'published';
            $body['publishedAt'] = '2031-03-01T10:00:00Z';
            $body['categoryIds'] = [$category];
            self::assertSame(201, $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->getStatusCode());
        }
        $scheduled = $this->post('scheduled');
        $scheduled['status'] = 'published';
        $scheduled['publishedAt'] = '2031-03-04T11:00:01+01:00';
        self::assertSame(201, $this->send($editor, 'POST', '/api/admin/blog/posts', $scheduled)->getStatusCode());
        $page = $this->client()->request('GET', '/api/blog/posts?category=guides&page=2')->toArray();
        self::assertSame([12, 2, 2, 2], [$page['total'], $page['page'], $page['pages'], \count($page['items'])]);
        self::assertSame(12, $this->client()->request('GET', '/api/blog/posts?category=' . $category)->toArray()['total']);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts?category=unknown')->getStatusCode());
        self::assertSame(0, $this->client()->request('GET', '/api/blog/posts?category=blog')->toArray()['total']);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/en/scheduled')->getStatusCode());
        self::assertStringNotContainsString('scheduled', $this->client()->request('GET', '/api/blog/sitemap')->getContent());
        self::assertSame(422, $this->client()->request('GET', '/api/blog/posts?page=0')->getStatusCode());
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts?locale=xx')->getStatusCode());
        $terms = $this->client()->request('GET', '/api/blog/terms/category')->toArray()['items'];
        self::assertSame(12, $terms[1]['count']);
    }

    public function testRejectedWritesLeaveEveryBlogTableUnchanged(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $id = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray()['id'];
        $snapshot = $this->snapshot();
        $cases = [
            ['categoryIds' => null],
            ['categoryIds' => ['key' => Term::DEFAULT_ID]], ['categoryIds'     => ['019a5ba0-0000-7000-8000-000000000099']],
            ['categoryIds' => [Term::DEFAULT_ID, Term::DEFAULT_ID]], ['status' => 'published'],
            ['teaserMediaId' => 'invalid'], ['status'                          => 'other'], ['publishedAt' => 'tomorrow'], ['publishedAt' => '2031-02-31T00:00:00Z'],
            ['translations' => []], ['translations'                            => [$body['translations'][0], $body['translations'][0]]],
            ['translations' => [['locale' => 'xx', 'title' => 'T', 'slug' => 't', 'excerpt' => '', 'bodyMarkdown' => 'x']]],
            ['translations' => [['locale' => 'en', 'title' => 'T', 'slug' => 'HELLO', 'excerpt' => '', 'bodyMarkdown' => 'x']]],
            ['translations' => [['locale' => 'en', 'title' => 'T', 'slug' => 'valid', 'excerpt' => '', 'bodyMarkdown' => 'x', 'noindex' => 'false']]],
            ['unknown' => true],
        ];

        foreach ($cases as $change) {
            $refused = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, array_replace($body, ['version' => 1], $change));
            self::assertSame(422, $refused->getStatusCode(), $refused->getContent(false));
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(422, $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->getStatusCode(), 'Duplicate locale/slug is refused before a write.');
        self::assertSame($snapshot, $this->snapshot());
        $conflict = $body;
        $conflict['translations'][0]['slug'] = 'fresh-slug';
        self::assertSame(422, $this->send($editor, 'POST', '/api/admin/blog/posts', $conflict)->getStatusCode(), 'A conflict in a later translation cannot leave a partial aggregate.');
        self::assertSame($snapshot, $this->snapshot());
        $conflict['translations'][1]['slug'] = 'fresh-slug';
        $conflict['translations'][0]['noindex'] = null;
        self::assertSame(422, $this->send($editor, 'POST', '/api/admin/blog/posts', $conflict)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame(409, $this->send($editor, 'DELETE', '/api/admin/blog/categories/' . Term::DEFAULT_ID)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame(404, $this->send($editor, 'PUT', '/api/admin/blog/posts/unknown', $body)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
    }

    #[TestWith(['post'])]
    #[TestWith(['page'])]
    public function testSavedKindCannotChangeAndSameKindUpdatesPreserveOmittedMemberships(string $kind): void
    {
        $editor = $this->editor();
        $body = [...$this->post(), 'kind' => $kind, 'newTags' => ['Original tag']];

        if ('page' === $kind) {
            $body['blocks'] = [['type' => 'text', 'translations' => ['en' => ['body' => 'Original block']]]];
            $body['translations'] = array_map(static fn (array $row): array => [...$row, 'bodyMarkdown' => ''], $body['translations']);
        }
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $id = $created->toArray()['id'];
        $url = '/api/admin/blog/posts/' . $id;
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'not_planned'])->getStatusCode());
        $current = $this->send($editor, 'GET', $url)->toArray();
        self::assertSame($kind, $current['kind']);
        self::assertNotEmpty($current['tagIds']);
        $snapshot = $this->snapshot();
        $change = [...$body, 'version' => $current['version'], 'kind' => 'page' === $kind ? 'post' : 'page', 'categoryIds' => [], 'tagIds' => [], 'newTags' => ['Rejected tag'], 'blocks' => []];
        $change['translations'][0]['bodyMarkdown'] = 'Rejected body';

        foreach ([[], [['type' => 'unknown']]] as $blocks) {
            $refused = $this->send($editor, 'PUT', $url, [...$change, 'blocks' => $blocks]);
            self::assertSame(422, $refused->getStatusCode(), $refused->getContent(false));
            self::assertSame([['field' => 'kind', 'code' => 'immutable', 'message' => 'You cannot change the type of saved content']], $refused->toArray(false)['violations']);
            self::assertSame($snapshot, $this->snapshot(), 'Kind, body, blocks, terms, snapshots, placements and route revisions stay unchanged.');
            self::assertSame($current, $this->send($editor, 'GET', $url)->toArray());
        }

        unset($body['categoryIds'], $body['newTags']);
        $body['version'] = $current['version'];
        $body['translations'][0]['title'] = 'Allowed same-kind edit';
        $saved = $this->send($editor, 'PUT', $url, $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $stored = $this->send($editor, 'GET', $url)->toArray();
        self::assertSame($kind, $stored['kind']);
        self::assertSame($current['version'] + 1, $stored['version']);
        self::assertSame('Allowed same-kind edit', array_column($stored['translations'], 'title', 'locale')['en']);
        self::assertSame($current['categoryIds'], $stored['categoryIds']);
        self::assertSame($current['tagIds'], $stored['tagIds']);
    }

    public function testCategoryCrudDefaultSeedAndDeletionProtection(): void
    {
        $editor = $this->editor();
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_term'));
        self::assertSame(7, self::db()->fetchOne('SELECT COUNT(*) FROM blog_term_translation'));
        $body = ['sortOrder' => 4, 'translations' => [['locale' => 'en', 'name' => 'News', 'slug' => 'news']]];
        $id = $this->send($editor, 'POST', '/api/admin/blog/categories', $body)->toArray()['id'];
        $body['translations'][0]['name'] = 'Updates';
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/categories/' . $id, $body)->getStatusCode());
        self::assertSame('Updates', $editor->request('GET', '/api/admin/blog/categories/' . $id)->toArray()['translations'][0]['name']);
        $post = $this->post();
        $post['categoryIds'] = [$id];
        $postId = $this->send($editor, 'POST', '/api/admin/blog/posts', $post)->toArray()['id'];
        $snapshot = $this->snapshot();
        self::assertSame(409, $this->send($editor, 'DELETE', '/api/admin/blog/categories/' . $id)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        $post['version'] = 1;
        $post['categoryIds'] = [Term::DEFAULT_ID];
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $postId, $post)->getStatusCode());
        $term = $editor->request('GET', '/api/admin/blog/categories/' . $id)->toArray();
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/categories/' . $id . '/trash', ['confirm' => true, 'usageRevision' => $term['usageRevision']])->getStatusCode());
        self::assertSame(204, $this->send($editor, 'DELETE', '/api/admin/blog/categories/' . $id)->getStatusCode());
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_term'));
    }

    public function testAnonymousAndContactCannotReadOrMutateAndBadOriginsWriteNothing(): void
    {
        $editor = $this->editor(Profile::Admin);
        $id = $this->send($editor, 'POST', '/api/admin/blog/posts', $this->post())->toArray()['id'];
        $contact = $this->editor(Profile::Contact);
        $snapshot = $this->snapshot();

        foreach (['posts', 'categories'] as $kind) {
            $record = 'posts' === $kind ? $id : Term::DEFAULT_ID;

            foreach ([['GET', ''], ['GET', '/' . $record], ['POST', ''], ['PUT', '/' . $record], ['DELETE', '/' . $record]] as [$method, $suffix]) {
                $url = '/api/admin/blog/' . $kind . $suffix;

                foreach ([[$contact, 403], [$this->client(), 401]] as [$client, $status]) {
                    $response = 'GET' === $method ? $client->request('GET', $url) : $this->send($client, $method, $url, $this->post());
                    self::assertSame($status, $response->getStatusCode(), $method . ' ' . $url);
                    self::assertStringNotContainsString('Heading', $response->getContent(false));
                    self::assertSame($snapshot, $this->snapshot());
                }
            }
        }
        $forged = $editor->request('PUT', '/api/admin/blog/posts/' . $id, ['headers' => ['Origin' => 'https://evil.invalid'], 'json' => $this->post()]);
        self::assertSame(403, $forged->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());

        foreach (['publish', 'withdraw'] as $action) {
            self::assertSame(403, $this->send($contact, 'POST', '/api/admin/blog/posts/' . $id . '/' . $action)->getStatusCode());
            self::assertSame(401, $this->send($this->client(), 'POST', '/api/admin/blog/posts/' . $id . '/' . $action)->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
    }

    public function testReplacingTranslationsRedirectsPublishedOldSlugsAndRemovesOmittedLanguages(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $body['status'] = 'published';
        $body['publishedAt'] = '2031-03-01T00:00:00Z';
        $id = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray()['id'];
        $body['version'] = 1;
        $body['translations'] = [$body['translations'][0]];
        $body['translations'][0]['slug'] = 'renamed';
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body)->getStatusCode());
        $old = $this->client()->request('GET', '/api/blog/posts/en/hello');
        self::assertSame(301, $old->getStatusCode());
        self::assertSame('/api/blog/posts/en/renamed', $old->getHeaders(false)['location'][0]);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/de/hallo')->getStatusCode());
        $detail = $this->client()->request('GET', '/api/blog/posts/en/renamed')->toArray();
        self::assertSame([['locale' => 'en', 'slug' => 'renamed', 'path' => '/en/blog/renamed']], $detail['alternates']);
        self::assertSame(0, $this->client()->request('GET', '/api/blog/posts?locale=de')->toArray()['total']);
        self::assertSame(0, $this->client()->request('GET', '/api/blog/categories?locale=de')->toArray()['items'][0]['count']);
        self::assertCount(8, $this->client()->request('GET', '/api/blog/sitemap')->toArray()['items']);
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_translation'));
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_category'));
    }

    public function testRenamingTheUsedDefaultCategorySurvivesSeedingAndRejectedCategoryWrites(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $body['status'] = 'published';
        $body['publishedAt'] = '2031-03-01T00:00:00Z';
        self::assertSame(201, $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->getStatusCode());
        $category = ['sortOrder' => 8, 'translations' => [['locale' => 'en', 'name' => 'Journal', 'slug' => 'journal']]];
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/categories/' . Term::DEFAULT_ID, $category)->getStatusCode());
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        $categories = $this->client()->request('GET', '/api/blog/categories')->toArray()['items'];
        self::assertSame('Journal', $categories[0]['name']);
        self::assertSame(1, $categories[0]['count']);
        self::assertSame(1, $this->client()->request('GET', '/api/blog/posts?category=journal')->toArray()['total']);
        $snapshot = $this->snapshot();

        foreach ([['sortOrder' => -1], ['sortOrder' => null], ['translations' => []], ['translations' => [$category['translations'][0], $category['translations'][0]]]] as $change) {
            self::assertSame(422, $this->send($editor, 'PUT', '/api/admin/blog/categories/' . Term::DEFAULT_ID, array_replace($category, $change))->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(409, $this->send($editor, 'POST', '/api/admin/blog/categories', $category)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
    }

    public function testNoindexTranslationsAreExcludedFromSitemapAfterUnavailableMediaIsCorrected(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $body['status'] = 'published';
        $body['publishedAt'] = '2031-03-01T00:00:00Z';
        $body['teaserMediaId'] = '019a5ba0-0000-7000-8000-000000000099';
        $body['translations'][1]['noindex'] = true;
        $body['translations'][0]['seoTitle'] = 'Search title';
        $body['translations'][0]['metaDescription'] = 'Search description';
        $draft = $this->send($editor, 'POST', '/api/admin/blog/posts', [...$body, 'status' => 'draft', 'publishedAt' => null]);
        self::assertSame(201, $draft->getStatusCode());
        $id = $draft->toArray()['id'];
        $body['version'] = 1;
        $snapshot = $this->snapshot();
        $rejected = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body);
        self::assertSame(422, $rejected->getStatusCode());
        self::assertSame([['field' => 'teaserMediaId.' . $body['teaserMediaId'], 'code' => 'invalid']], $rejected->toArray(false)['violations']);
        self::assertSame($snapshot, $this->snapshot());
        $body['teaserMediaId'] = null;
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body)->getStatusCode());
        $sitemap = $this->client()->request('GET', '/api/blog/sitemap')->toArray()['items'];
        self::assertCount(8, $sitemap);
        self::assertCount(1, array_filter($sitemap, static fn (array $row): bool => '/en/blog/hello' === $row['path'] && 1 === count($row['alternates'])));
        $xml = $this->client()->request('GET', '/api/blog/sitemap.xml');
        self::assertSame(200, $xml->getStatusCode());
        self::assertStringContainsString('hreflang="x-default"', $xml->getContent());
        self::assertStringContainsString('hreflang="en"', $xml->getContent());
        $document = new \DOMDocument();
        self::assertTrue($document->loadXML($xml->getContent(), \LIBXML_NONET));
        $xpath = new \DOMXPath($document);
        $xpath->registerNamespace('s', 'http://www.sitemaps.org/schemas/sitemap/0.9');
        $xpath->registerNamespace('x', 'http://www.w3.org/1999/xhtml');
        self::assertSame(1.0, $xpath->evaluate('count(//s:url[contains(s:loc, "/en/blog/hello")])'));
        self::assertSame(0.0, $xpath->evaluate('count(//s:url[contains(s:loc, "/en/blog/hello")]/x:link[@hreflang="de"])'));
        self::assertStringNotContainsString('/de/blog/hallo', $xml->getContent());
        self::assertSame(304, $this->client()->request('GET', '/api/blog/sitemap.xml', ['headers' => ['If-None-Match' => $xml->getHeaders()['etag'][0]]])->getStatusCode());
        $detail = $this->client()->request('GET', '/api/blog/posts/en/hello')->toArray();
        self::assertNull($detail['teaserMediaId']);
        self::assertNull($detail['teaserMedia']);
        self::assertSame(['title' => 'Search title', 'description' => 'Search description', 'noindex' => false, 'nofollow' => false], $detail['seo']);
    }

    public function testWriteOnlyPermissionCannotPublishThroughReplacementOrAction(): void
    {
        $editor = $this->editor();
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->publish = false;
        $body = $this->post();
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode());
        $id = $created->toArray()['id'];
        $snapshot = $this->snapshot();

        foreach ([['status' => 'published', 'publishedAt' => '2031-03-01T00:00:00Z'], ['publishedAt' => '2031-03-05T00:00:00Z']] as $change) {
            $response = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, array_replace($body, ['version' => 1], $change));
            self::assertSame(403, $response->getStatusCode(), $response->getContent(false));
            self::assertSame($snapshot, $this->snapshot());
        }
        $published = $this->post('cannot-publish');
        $published['status'] = 'published';
        $published['publishedAt'] = '2031-03-01T00:00:00Z';
        self::assertSame(403, $this->send($editor, 'POST', '/api/admin/blog/posts', $published)->getStatusCode());
        self::assertSame(403, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        $body['version'] = 1;
        $body['translations'][0]['title'] = 'Allowed editorial edit';
        $saved = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body);
        self::assertSame(200, $saved->getStatusCode());
        self::assertSame(2, $saved->toArray()['version']);
    }

    public function testWriteOnlySaveRefreshesOnlyExistingPageLanguages(): void
    {
        $editor = $this->editor();
        $id = $this->draft($editor, 'original', true);
        $url = '/api/admin/blog/posts/' . $id;
        $live = $this->send($editor, 'POST', $url . '/publish')->toArray();
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        $body = [...$this->post('original'), 'version' => $live['version'], 'status' => 'published', 'publishedAt' => $live['publishedAt']];
        $body['translations'][0]['title'] = 'Corrected';
        $body['translations'][1]['slug'] = 'neu';
        self::assertSame(403, $this->send($editor, 'PUT', $url, [...$body, 'publishedAt' => '2001-01-01T00:00:00Z'])->getStatusCode());
        $saved = $this->send($editor, 'PUT', $url, $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame('neu', array_column($editor->request('GET', $url)->toArray()['translations'], 'slug', 'locale')['de']);
        $public = $this->client();
        self::assertSame('Corrected', $public->request('GET', '/api/pages/en/blog/original')->toArray()['name']);
        self::assertSame(404, $public->request('GET', '/api/pages/de/blog/neu')->getStatusCode());
    }

    public function testWriteOnlyPermissionCanEditLiveTextWithoutChangingPublication(): void
    {
        $editor = $this->editor();
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $body = $this->post();
        $body['status'] = 'published';
        $body['publishedAt'] = '2031-03-01T10:00:00Z';
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $permissions->publish = false;
        $body['version'] = $created['version'];
        $body['publishedAt'] = '2031-03-01T11:00:00+01:00';
        $body['translations'][0]['title'] = 'Live editorial correction';
        $saved = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame(2, $saved->toArray()['version']);
        self::assertSame('published', $saved->toArray()['status']);
        $snapshot = $this->snapshot();
        $body['version'] = 2;
        $body['status'] = 'draft';
        self::assertSame(403, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], $body)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
    }

    public function testStaleAndMissingVersionsCannotOverwriteAnotherEditorsSave(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray();
        self::assertSame(1, $created['version']);
        $first = $body;
        $first['version'] = 1;
        $first['translations'][0]['title'] = 'First editor saved';
        $saved = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], $first);
        self::assertSame(200, $saved->getStatusCode());
        self::assertSame(2, $saved->toArray()['version']);
        $snapshot = $this->snapshot();
        $stale = $body;
        $stale['version'] = 1;
        $stale['status'] = 'published';
        $stale['publishedAt'] = '2031-03-01T00:00:00Z';
        $refused = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], $stale);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame('version_conflict', $refused->toArray(false)['code']);
        self::assertSame(2, $refused->toArray(false)['currentVersion']);
        self::assertSame($snapshot, $this->snapshot());

        foreach ([[], ['version' => null], ['version' => 0], ['version' => '2']] as $version) {
            self::assertSame(422, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], array_replace($body, $version))->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
        $fresh = $body;
        $fresh['version'] = 2;
        $fresh['translations'][0]['title'] = 'Reviewed latest before saving';
        $recovered = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $created['id'], $fresh);
        self::assertSame(200, $recovered->getStatusCode());
        self::assertSame(3, $recovered->toArray()['version']);
    }

    public function testAtomicRepositoryGuardRejectsAWriteThatPassedAnEarlierRead(): void
    {
        $editor = $this->editor();
        $body = $this->post();
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $id = $created['id'];
        $blog = self::getContainer()->get(BlogRepository::class);
        $old = $blog->post($id);
        self::assertNotNull($old);
        $translations = $blog->postTranslations($id);
        $body['version'] = 1;
        $body['translations'][0]['title'] = 'Concurrent successful save';
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $body)->getStatusCode());
        $snapshot = $this->snapshot();
        $replacement = new Post($id, $old->categoryIds, $old->status, $old->publishedAt, $old->teaserMediaId, 2);

        try {
            self::getContainer()->get(Transaction::class)->runWriting(fn () => $blog->savePost($replacement, $translations, 1));
            self::fail('The compare-and-set must reject the stale snapshot before deleting any translations.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        self::assertSame($snapshot, $this->snapshot());
    }

    private function draft(Client $editor, string $slug, bool $englishOnly = false): string
    {
        $body = $this->post($slug);

        if ($englishOnly) {
            $body['translations'] = [$body['translations'][0]];
        }

        return $editor->request('POST', '/api/admin/blog/posts', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray()['id'];
    }

    /** @return array<string, mixed> */
    private function post(string $slug = 'hello'): array
    {
        return ['status' => 'draft', 'categoryIds' => [Term::DEFAULT_ID], 'translations' => [
            ['locale' => 'en', 'title' => 'Hello', 'slug' => $slug, 'excerpt' => 'Excerpt', 'bodyMarkdown' => "## Heading\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))"],
            ['locale' => 'de', 'title' => 'Hallo', 'slug' => 'hello' === $slug ? 'hallo' : $slug, 'excerpt' => 'Auszug', 'bodyMarkdown' => 'Text'],
        ]];
    }

    private function editor(Profile $profile = Profile::Editorial): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        $client = $this->client();
        self::signInAs($client, self::staff(uniqid('blog-', true) . '@example.org', profiles: [$profile]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $url, array $body = []): ResponseInterface
    {
        $response = $client->request($method, $url, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);

        if ('POST' === $method && '/api/admin/blog/posts' === $url && 201 === $response->getStatusCode()) {
            $this->fixtureContentPage($response->toArray()['id']);
        }

        return $response;
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $snapshot = [];

        // Order by the leading key columns only: PostgreSQL cannot order JSON columns (release CI, #732).
        foreach (['blog_post' => 'ORDER BY 1', 'blog_post_translation' => 'ORDER BY 1', 'blog_term' => 'ORDER BY 1', 'blog_term_translation' => 'ORDER BY 1', 'blog_post_category' => 'ORDER BY 1, 2', 'blog_post_tag' => 'ORDER BY 1, 2', 'blog_term_alias' => 'ORDER BY 1', 'tree_node' => 'ORDER BY 1', 'tree_key' => 'ORDER BY 1'] as $table => $order) {
            $snapshot[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ' . $order);
        }

        foreach (['content_block' => 'ORDER BY 1', 'content_block_text' => 'ORDER BY 1, 2', 'content_language_state' => 'ORDER BY 1, 2', 'content_snapshot' => 'ORDER BY 1', 'managed_page' => 'ORDER BY 1', 'managed_page_catalog' => 'ORDER BY 1', 'navigation_entry' => 'ORDER BY 1'] as $table => $order) {
            $snapshot[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ' . $order);
        }

        return $snapshot;
    }
}
