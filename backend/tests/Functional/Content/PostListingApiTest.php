<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\WriteTaxonomy;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Fixtures\V4PageRows;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
#[Group('critical')]
final class PostListingApiTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    private string $categoryId = '';

    public function testLeadCaptionBelongsToThePublishedPostLanguageOnly(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'hub');
        $asset = new \App\Core\Media\Domain\MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $asset->alt = ['en' => 'Sea', 'de' => 'Meer', 'fr' => 'Mer'];
        $asset->caption = ['en' => 'PRIVATE-LIBRARY'];
        $asset->addVariant(320, 160, 20);
        $asset->markReady();
        \App\Tests\Support\ReleasedPreviewFixture::grant($asset);
        $em = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        $body = $this->body('post', 'coast', $listing['entryId']);
        $body['teaserMediaId'] = $asset->id;
        $body['translations'][0]['teaserCaption'] = str_repeat('a', 2001);
        $headers = ['Origin' => 'http://localhost'];
        self::assertSame(422, $client->request('POST', '/api/admin/pages', ['headers' => $headers, 'json' => $body])->getStatusCode());
        $body['translations'][0]['teaserCaption'] = 'At sea';
        $body['translations'][1]['teaserCaption'] = 'Auf See';
        $body['translations'][2]['teaserCaption'] = 'En mer';
        $post = $client->request('POST', '/api/admin/pages', ['headers' => $headers, 'json' => $body])->toArray();
        self::assertSame('At sea', array_column($post['translations'], 'teaserCaption', 'locale')['en']);

        $change = $this->change($post);
        $change['teaserMediaId'] = $asset->id;

        foreach ($change['translations'] as $index => $row) {
            if ('fr' === $row['locale']) {
                $change['translations'][$index]['teaserCaption'] = '';
            } else {
                unset($change['translations'][$index]['teaserCaption']);
            }
        }
        $url = '/api/admin/pages/' . $post['id'];
        $updated = $client->request('PUT', $url, ['headers' => $headers, 'json' => $change])->toArray();
        $captions = array_column($updated['translations'], 'teaserCaption', 'locale');
        self::assertSame('At sea', $captions['en']);
        self::assertSame('Auf See', $captions['de']);
        self::assertSame('', $captions['fr']);

        foreach (['en' => 'At sea', 'de' => 'Auf See'] as $locale => $caption) {
            $this->state($client, $listing['id'], $locale, 'published');
            $this->state($client, $post['id'], $locale, 'published');
            $detail = $client->request('GET', '/api/pages/' . $locale . '/hub/coast');
            self::assertSame($caption, $detail->toArray()['teaserCaption']);
            self::assertStringNotContainsString('PRIVATE-LIBRARY', $detail->getContent());
            $cards = $client->request('GET', '/api/pages/' . $locale . '/hub')->toArray()['children'];
            self::assertSame($post['id'], $cards[0]['id']);
            self::assertArrayNotHasKey('teaserCaption', $cards[0]);
        }

        $body = $this->body('post', 'redacted', $listing['entryId']);
        $body['teaserMediaId'] = $asset->id;
        $body['translations'][0]['teaserCaption'] = 'info@example.com  info@example.com';
        $redacted = $client->request('POST', '/api/admin/pages', ['headers' => $headers, 'json' => $body])->toArray();
        $this->state($client, $redacted['id'], 'en', 'published');
        self::assertArrayNotHasKey('teaserCaption', $client->request('GET', '/api/pages/en/hub/redacted')->toArray());

        $draft = $this->change($client->request('GET', $url)->toArray());
        $draft['teaserMediaId'] = $asset->id;

        foreach ($draft['translations'] as $index => $row) {
            if ('en' === $row['locale']) {
                $draft['translations'][$index]['teaserCaption'] = 'New caption';
            }
        }
        self::assertSame(200, $client->request('PUT', $url, ['headers' => $headers, 'json' => $draft])->getStatusCode());
        $public = '/api/pages/en/hub/coast';
        self::assertSame('At sea', $client->request('GET', $public)->toArray()['teaserCaption']);
        $this->state($client, $post['id'], 'en', 'published');
        self::assertSame('New caption', $client->request('GET', $public)->toArray()['teaserCaption']);

        $em = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $image = $em->find(\App\Core\Media\Domain\MediaAsset::class, $asset->id);
        self::assertNotNull($image);
        $image->decideRelease(null, []);
        $em->flush();
        self::assertArrayNotHasKey('teaserCaption', $client->request('GET', $public)->toArray());
    }

    public function testNestedPostRequiresLiveVisibleListingInTheRequestedLanguage(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'listing', 'hub');
        $folder = Uuid::v7()->toRfc4122();
        self::getContainer()->get(\App\Core\Shared\Application\Trees::class)->insertChild('nav:main', $folder, $parent['entryId']);
        self::getContainer()->get(Connection::class)->insert('navigation_entry', ['id' => $folder, 'labels' => '{"en":"Folder"}', 'target_type' => 'group', 'target_value' => '', 'visible' => true, 'new_tab' => false], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN, 'new_tab' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $sub = $this->create($client, 'listing', 'nested', $folder);
        $post = $this->create($client, 'post', 'nested-canary', $sub['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $absent = static function () use ($client): void {
            $hub = $client->request('GET', '/api/pages/en/hub')->toArray();
            self::assertSame(0, $hub['total']);
            self::assertSame([], $hub['children']);
            self::assertSame([], $hub['topics']);
            self::assertStringNotContainsString('nested-canary', $client->request('GET', '/api/feed?locale=en&listing=hub')->getContent());
        };
        $this->state($client, $parent['id'], 'en', 'published');
        $this->state($client, $post['id'], 'en', 'published');
        $absent();
        $this->state($client, $sub['id'], 'de', 'published');
        $absent();
        $this->state($client, $sub['id'], 'en', 'published');
        self::assertSame(1, $client->request('GET', '/api/pages/en/hub')->toArray()['total']);
        $db->update('page', ['visible_from' => '2099-01-01 00:00:00'], ['id' => $sub['id']]);
        $absent();
        $db->update('page', ['visible_from' => null, 'visible_until' => '2000-01-01 00:00:00'], ['id' => $sub['id']]);
        $absent();
        $db->update('page', ['visible_until' => null], ['id' => $sub['id']]);
        $db->update('navigation_entry', ['visible' => false], ['id' => $folder], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $absent();
        $db->update('navigation_entry', ['visible' => true], ['id' => $folder], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $db->update('navigation_entry', ['visible' => false], ['id' => $sub['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $absent();
        self::assertSame(1, $client->request('GET', '/api/pages/en/hub/nested')->toArray()['total']);
    }

    public function testTrashRequiresPublicationInTheRequestedLanguage(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $this->state($client, $listing['id'], 'en', 'published');

        foreach (['page' => 'about', 'post' => 'journal/story'] as $type => $path) {
            $page = $this->create($client, $type, basename($path), 'post' === $type ? $listing['entryId'] : null);
            $this->state($client, $page['id'], 'en', 'published');
            self::assertSame(200, $client->request('GET', '/api/pages/en/' . $path)->getStatusCode());
            self::assertSame(200, $client->request('POST', '/api/admin/pages/' . $page['id'] . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['publicationRevision' => $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray()['publicationRevision'], 'version' => $page['version']]])->getStatusCode());
            $gone = $client->request('GET', '/api/pages/en/' . $path);
            self::assertSame(410, $gone->getStatusCode());
            self::assertNull(self::getContainer()->get(PageReader::class)->published($page['id'], 'en'));
            self::assertStringContainsString('no-store', $gone->getHeaders(false)['cache-control'][0]);
            self::assertSame(404, $client->request('GET', '/api/pages/de/' . $path)->getStatusCode());
            self::assertNotContains('/en/' . $path, array_column(self::getContainer()->get(\App\Core\Site\Application\PageDiscovery::class)->sitemap(), 'path'));
        }
    }

    public function testAParentCategoryNeedsAPublicPostAndItsAssignedCategoryInTheSameLanguage(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $listing = $this->create($client, 'listing', 'journal');
        $leaf = $this->subcategory('leaf', $this->categoryId);
        $posts = [];

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
            $post = $this->create($client, 'post', 'only-' . $locale, $listing['entryId']);
            $db->update('page_category', ['term_id' => $leaf], ['page_id' => $post['id']]);
            $posts[$locale] = $post['id'];
        }
        $paths = fn (): array => $this->categoryPaths([$this->categoryId])[$this->categoryId] ?? [];
        $this->state($client, $posts['en'], 'en', 'published');
        self::assertSame(['en' => '/en/journal/category/testing'], $paths(), 'The listing is public in German, the post is not.');
        $this->state($client, $posts['de'], 'de', 'published');
        self::assertSame(['de' => '/de/journal/category/testing', 'en' => '/en/journal/category/testing'], $paths());

        // The requested parent stays as it is; only the category that the posts carry changes.
        $db->update('blog_term', ['trashed' => true], ['id' => $leaf], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame([], $paths());
        $db->update('blog_term', ['trashed' => false], ['id' => $leaf], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $db->delete('blog_term_translation', ['term_id' => $leaf, 'locale' => 'de']);
        self::assertSame(['en' => '/en/journal/category/testing'], $paths());
    }

    public function testCategoryLinksReachThroughSubListingsAndExplicitMembersOnlyToPublicPosts(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $hub = $this->create($client, 'listing', 'hub');
        $sub = $this->create($client, 'listing', 'nested', $hub['entryId']);
        $other = $this->create($client, 'listing', 'other');
        $categories = $posts = [];

        foreach (['direct' => $sub, 'member' => $other, 'draft' => $sub, 'future' => $sub, 'trashed' => $sub] as $slug => $parent) {
            $categories[$slug] = $this->subcategory($slug, $this->categoryId);
            $posts[$slug] = $this->create($client, 'post', $slug, $parent['entryId'])['id'];
            $db->update('page_category', ['term_id' => $categories[$slug]], ['page_id' => $posts[$slug]]);

            if ('draft' !== $slug) {
                $this->state($client, $posts[$slug], 'en', 'published');
                $this->state($client, $posts[$slug], 'de', 'published');
            }
        }
        $db->update('page', ['visible_from' => '2099-01-01 00:00:00'], ['id' => $posts['future']]);
        $db->update('page', ['trashed' => true], ['id' => $posts['trashed']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $db->update('page', ['members' => json_encode([$posts['draft'], $posts['member']], \JSON_THROW_ON_ERROR)], ['id' => $sub['id']]);

        foreach ([[$hub, 'en'], [$hub, 'de'], [$sub, 'en'], [$other, 'de']] as [$listing, $locale]) {
            $this->state($client, $listing['id'], $locale, 'published');
        }
        // The German sub-listing is a draft, so only the other listing shows its own post there.
        $expected = [
            $categories['direct'] => ['en' => '/en/hub/category/testing/direct'],
            $categories['member'] => ['de' => '/de/other/category/testing/member', 'en' => '/en/hub/category/testing/member'],
            $this->categoryId     => ['de' => '/de/other/category/testing', 'en' => '/en/hub/category/testing'],
        ];
        self::assertEquals($expected, $this->categoryPaths([$this->categoryId, ...array_values($categories)]));
        self::assertEquals($expected, array_filter($this->categoryPaths(null)));

        // A hidden sub-listing no longer adds to its parent and shows its posts itself.
        $db->update('navigation_entry', ['visible' => false], ['id' => $sub['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame(['en' => '/en/hub/nested/category/testing/direct'], $this->categoryPaths([$categories['direct']])[$categories['direct']]);
        // A step above without a translation leaves no address.
        $db->delete('blog_term_translation', ['term_id' => $this->categoryId, 'locale' => 'en']);
        self::assertSame(['de' => '/de/other/category/testing/member'], $this->categoryPaths([$categories['member']])[$categories['member']]);
    }

    public function testCategoryLinkAndPostTrailFollowPublishedArchive(): void
    {
        $actions = ['admin.access', 'blog.read', 'navigation.write', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'structure.read', 'structure.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'story', $listing['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $leaf = self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['parentId' => $this->categoryId, 'translations' => [['locale' => 'en', 'name' => 'Leaf', 'slug' => 'leaf'], ['locale' => 'pl', 'name' => 'Liść', 'slug' => 'lisc']]]);
        $db->update('page_category', ['term_id' => $leaf], ['page_id' => $post['id']]);
        $url = '/api/admin/structure';
        $this->state($client, $listing['id'], 'en', 'published');
        $state = $client->request('GET', $url)->toArray();
        $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'link', 'labels' => [], 'visible' => true, 'newTab' => false, 'target' => ['type' => 'category', 'value' => $leaf]];
        $save = static fn (): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame('Liść', array_column($state['categories'], 'labels', 'id')[$leaf]['pl']);
        self::assertSame([], array_column($state['categories'], 'paths', 'id')[$leaf]);
        $unknown = $body;
        $unknown['target']['value'] = Uuid::v7()->toRfc4122();
        self::assertSame(422, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $unknown])->getStatusCode());
        self::assertSame($state, $client->request('GET', $url)->toArray());
        $response = $save();
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertStringNotContainsString('Leaf', $client->request('GET', '/api/navigation')->getContent());
        $this->state($client, $post['id'], 'en', 'published');
        $path = '/en/journal/category/testing';
        self::assertSame([['name' => 'Testing', 'href' => $path], ['name' => 'Leaf', 'href' => $path . '/leaf']], $client->request('GET', '/api/pages/en/journal/story')->toArray()['breadcrumb']);
        $state = $client->request('GET', $url)->toArray();
        self::assertSame(['en' => $path . '/leaf'], array_column($state['categories'], 'paths', 'id')[$leaf]);
        $trail = $client->request('GET', '/api/pages' . $path . '/leaf')->toArray()['breadcrumbs'];
        self::assertSame(['Public journal', 'Testing', 'Leaf'], array_column($trail, 'name'));
        self::assertSame(['/en/journal', $path, $path . '/leaf'], array_column($trail, 'path'));
        $tag = $client->request('GET', '/api/pages/en/journal/tag/guides')->toArray();
        self::assertSame(['/en/journal'], array_column($tag['breadcrumbs'], 'path'));
        self::assertArrayNotHasKey('breadcrumb', $tag);
        self::assertArrayNotHasKey('breadcrumb', $client->request('GET', '/api/pages/en/journal/story')->toArray()['categories'][0]);
        $link = static fn (): mixed => array_find($client->request('GET', '/api/navigation')->toArray()['items'], static fn (array $item): bool => ['en' => 'Leaf'] === $item['labels']);
        self::assertSame($path . '/leaf', $link()['paths']['en']);
        $db->update('blog_term_translation', ['slug' => 'new-leaf'], ['term_id' => $leaf, 'locale' => 'en']);
        self::assertSame($path . '/new-leaf', $link()['paths']['en']);
        $second = $this->create($client, 'listing', 'another');
        $db->update('page', ['members' => json_encode([$post['id']], JSON_THROW_ON_ERROR)], ['id' => $second['id']]);
        $this->state($client, $second['id'], 'en', 'published');
        self::assertSame($path . '/new-leaf', $link()['paths']['en']);
        $db->update('page', ['visible_until' => '2000-01-01 00:00:00'], ['id' => $listing['id']]);
        self::assertSame('/en/another/category/testing/new-leaf', $link()['paths']['en']);
        $db->update('page', ['visible_until' => null], ['id' => $listing['id']]);
        self::getContainer()->get(ModuleStates::class)->save('blog', false);
        self::assertStringNotContainsString('Leaf', $client->request('GET', '/api/navigation')->getContent());
        $off = $client->request('GET', $url)->toArray();
        self::assertSame([], $off['categories']);
        $change = [...$body, 'revision' => $off['revision'], 'routesRevision' => $off['routesRevision']];
        self::assertSame(422, $client->request('PUT', $url . '/' . $response->toArray()['selectedId'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change])->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save('blog', true);
        $db->update('blog_term', ['trashed' => true], ['id' => $leaf], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $missing = $client->request('GET', $url)->toArray();
        self::assertNotContains($leaf, array_column($missing['categories'], 'id'));
        self::assertStringNotContainsString('Leaf', $client->request('GET', '/api/navigation')->getContent());
        $unchanged = [...$body, 'revision' => $missing['revision'], 'routesRevision' => $missing['routesRevision']];
        self::assertSame(200, $client->request('PUT', $url . '/' . $response->toArray()['selectedId'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $unchanged])->getStatusCode());
        $db->update('blog_term', ['trashed' => false], ['id' => $leaf], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $actions = array_values(array_diff($actions, ['blog.read']));
        $redacted = $client->request('GET', $url)->toArray();
        self::assertSame([], $redacted['categories']);
        self::assertStringNotContainsString($leaf, json_encode($redacted, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('new-leaf', json_encode($redacted, \JSON_THROW_ON_ERROR));
        $edit = [...$body, 'revision' => $redacted['revision'], 'routesRevision' => $redacted['routesRevision']];
        self::assertSame(403, $client->request('PUT', $url . '/' . $response->toArray()['selectedId'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $edit])->getStatusCode());
        self::assertSame(403, $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $edit])->getStatusCode());
        self::assertSame($redacted, $client->request('GET', $url)->toArray());
        self::assertSame($path . '/new-leaf', $link()['paths']['en']);
        $db->update('page', ['visible_until' => '2000-01-01 00:00:00'], ['id' => $post['id']]);
        self::assertStringNotContainsString('Leaf', $client->request('GET', '/api/navigation')->getContent());
    }

    public function testPublicationOrderPrecedesPublicFeedAndDefaultPostAdminPagination(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $listing = $this->create($client, 'listing', 'journal');
        $other = $this->create($client, 'listing', 'other');
        $this->state($client, $listing['id'], 'en', 'published');
        $this->state($client, $other['id'], 'en', 'published');
        $ids = [];

        for ($i = 0; $i < 21; ++$i) {
            $clock->advance(60);
            $post = $this->create($client, 'post', 'order-' . $i, $listing['entryId']);
            $ids[] = $post['id'];
            $publication = self::getContainer()->get(PagePublication::class);
            $check = $publication->check($post['id'], 'en');
            $language = array_find($publication->languages($post['id']), static fn (array $row): bool => 'en' === $row['locale']);
            self::assertNotNull($language);
            $publication->change($post['id'], 'en', ['to' => 'published', 'revision' => $language['version'], 'checkRevision' => $check['checkRevisions']['en']]);
        }
        $db = self::getContainer()->get(Connection::class);
        $old = array_slice($ids, 0, 18);
        $equal = array_slice($ids, 18);
        rsort($old, SORT_STRING);
        rsort($equal, SORT_STRING);
        $expected = [...$equal, ...$old];
        $ascending = $ids;
        sort($ascending, SORT_STRING);

        foreach ($ascending as $i => $id) {
            $db->update('page', ['published_at' => in_array($id, $equal, true) ? '2026-02-01 00:00:00' : '2026-01-01 00:00:00', 'updated_at' => sprintf('2030-01-01 00:00:%02d', 59 - $i)], ['id' => $id]);
        }
        $draft = $this->create($client, 'post', 'order-draft', $listing['entryId']);
        $db->update('page', ['published_at' => null], ['id' => $draft['id']]);
        $outside = $this->create($client, 'post', 'outside-canary', $other['entryId']);
        $this->state($client, $outside['id'], 'en', 'published');

        foreach (['/api/posts?locale=en&listing=journal', '/api/pages/en/journal?locale=en'] as $url) {
            $key = str_starts_with($url, '/api/posts') ? 'items' : 'children';
            self::assertSame(array_slice($expected, 0, 20), array_column($client->request('GET', $url)->toArray()[$key], 'id'));
            self::assertSame(array_slice($expected, 20), array_column($client->request('GET', $url . '&page=2')->toArray()[$key], 'id'));
        }
        $feed = $client->request('GET', '/api/feed?locale=en&listing=journal');
        self::assertSame(200, $feed->getStatusCode());
        $xml = new \DOMDocument();
        self::assertTrue($xml->loadXML($feed->getContent(), \LIBXML_NONET));
        $xpath = new \DOMXPath($xml);
        $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
        $entries = $xpath->query('/a:feed/a:entry/a:id');
        self::assertInstanceOf(\DOMNodeList::class, $entries);
        $actual = [];

        foreach ($entries as $entry) {
            self::assertInstanceOf(\DOMElement::class, $entry);
            $actual[] = $entry->textContent;
        }
        self::assertSame(array_map(static fn (string $id): string => 'urn:uuid:' . $id, array_slice($expected, 0, 20)), $actual);
        self::assertStringNotContainsString('order-draft', $feed->getContent());
        self::assertStringNotContainsString('outside-canary', $feed->getContent());
        $url = '/api/admin/pages?type=post&search=order-&pageSize=100';
        self::assertSame([...$expected, $draft['id']], array_column($client->request('GET', $url)->toArray()['items'], 'id'));
        self::assertSame(array_slice($expected, 2, 2), array_column($client->request('GET', '/api/admin/pages?type=post&search=order-&pageSize=2&page=2')->toArray()['items'], 'id'));
        self::assertSame($ascending, array_column($client->request('GET', $url . '&state=published&sort=changed')->toArray()['items'], 'id'));
        self::assertSame([...$old, ...$equal, $draft['id']], array_column($client->request('GET', $url . '&sort=publication&direction=asc')->toArray()['items'], 'id'));
    }

    public function testLaterPostTranslationLeavesEntryLabelsUnchanged(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'news');
        $body = $this->body('post', 'entry', $listing['entryId']);
        $german = $body['translations'][1];
        $body['translations'] = [$body['translations'][0]];
        $post = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray();
        $change = $this->change($post);
        $change['translations'][] = $german;
        $updated = $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change]);
        self::assertSame(200, $updated->getStatusCode(), $updated->getContent(false));
        self::assertContains('de', array_column($updated->toArray()['translations'], 'locale'));
        $labels = self::getContainer()->get(Connection::class)->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', [$post['entryId']]);
        self::assertSame(['en' => 'Public entry'], json_decode((string) $labels, true, 4, \JSON_THROW_ON_ERROR));
    }

    public function testLaterTranslationsUsePublishedTitlesWhenEntryLabelsAreAbsent(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'page', 'services');

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $parent['id'], $locale, 'published');
        }

        foreach (['page', 'listing'] as $type) {
            $body = $this->body($type, $type, $parent['entryId']);
            $body['translations'] = [['locale' => 'en', 'title' => 'Original ' . $type, 'slug' => $type, 'slugAutomatic' => false]];
            $created = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
            self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
            $page = $created->toArray();
            $this->state($client, $page['id'], 'en', 'published');
            $change = $this->change($page);
            $change['translations'][] = ['locale' => 'de', 'title' => 'Translated ' . $type, 'slug' => $type, 'slugAutomatic' => false];
            $updated = $client->request('PUT', '/api/admin/pages/' . $page['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change]);
            self::assertSame(200, $updated->getStatusCode(), $updated->getContent(false));
            $labels = json_decode((string) self::getContainer()->get(Connection::class)->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', [$page['entryId']]), true, 4, \JSON_THROW_ON_ERROR);
            self::assertSame('page' === $type ? [] : ['en' => 'Original listing'], $labels);
            $this->state($client, $page['id'], 'de', 'published');
            $parentPage = $client->request('GET', '/api/pages/de/services')->toArray();
            $card = array_find($parentPage['children'], static fn (array $row): bool => $row['id'] === $page['id']);
            self::assertNotNull($card);
            self::assertSame('Translated ' . $type, $card['title']);
            $translated = $client->request('GET', '/api/pages/de/services/' . $type)->toArray();
            self::assertSame(['Public services', 'Translated ' . $type], array_column($translated['breadcrumbs'], 'name'));

            if ('listing' === $type) {
                $postBody = $this->body('post', 'entry', $page['entryId']);
                $postBody['translations'] = [['locale' => 'de', 'title' => 'Public entry', 'slug' => 'entry', 'slugAutomatic' => false]];
                $postResponse = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $postBody]);
                self::assertSame(201, $postResponse->getStatusCode(), $postResponse->getContent(false));
                $post = $postResponse->toArray();
                $this->state($client, $post['id'], 'de', 'published');
                $archive = $client->request('GET', '/api/pages/de/services/listing/tag/guides')->toArray();
                $lastCrumb = array_last($archive['breadcrumbs']);
                self::assertNotNull($lastCrumb);
                self::assertSame('Translated listing', $lastCrumb['name'], 'The website takes its archive name from the last breadcrumb.');
            }
        }
    }

    public function testParentCardsStopAtFirstPublicLevelAndRespectVisibilityLanguageAndLimit(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'page', 'services');
        $child = $this->create($client, 'page', 'hosting', $parent['entryId']);
        $grandchild = $this->create($client, 'page', 'details', $child['entryId']);

        foreach ([$parent, $child, $grandchild] as $page) {
            $this->state($client, $page['id'], 'en', 'published');
        }
        $db = self::getContainer()->get(Connection::class);
        $db->update('navigation_entry', ['labels' => '{"en":"Hosting","de":"Hosting"}'], ['id' => $child['entryId']]);
        $read = static fn (): array => $client->request('GET', '/api/pages/en/services')->toArray()['children'];
        self::assertSame([$child['id']], array_column($read(), 'id'), 'Grandchildren do not flatten into the first public level.');
        self::assertSame('/en/services/hosting', $read()[0]['path']);
        self::assertArrayNotHasKey('publishedAt', $read()[0]);
        self::assertSame('Hosting', $read()[0]['title']);
        $childPage = $client->request('GET', '/api/pages/en/services/hosting')->toArray();
        self::assertSame('Public hosting', $childPage['title']);
        self::assertSame(['Public services', 'Hosting'], array_column($childPage['breadcrumbs'], 'name'));

        foreach ([['visible_from' => '2099-01-01 00:00:00'], ['visible_until' => '2000-01-01 00:00:00'], ['trashed' => true]] as $hidden) {
            $db->update('page', $hidden, ['id' => $child['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            self::assertNotContains($child['id'], array_column($read(), 'id'));
            $db->update('page', ['visible_from' => null, 'visible_until' => null, 'trashed' => false], ['id' => $child['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        }
        $db->update('navigation_entry', ['visible' => false], ['id' => $child['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame([], $read(), 'A hidden structure entry hides its subtree.');
        $db->update('navigation_entry', ['visible' => true], ['id' => $child['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $this->state($client, $child['id'], 'en', 'draft');
        self::assertNotContains($child['id'], array_column($read(), 'id'));
        $this->state($client, $child['id'], 'en', 'published');
        $this->state($client, $parent['id'], 'de', 'published');
        $db->delete('page_language_state', ['page_id' => $child['id'], 'locale' => 'de']);
        $db->delete('page_translation', ['page_id' => $child['id'], 'locale' => 'de']);
        self::assertSame([], $client->request('GET', '/api/pages/de/services')->toArray()['children']);
        $expected = [$child['id']];

        for ($i = 0; $i < 12; ++$i) {
            $page = $this->create($client, 'page', 'service-' . $i, $parent['entryId']);
            $publication = self::getContainer()->get(PagePublication::class);
            $check = $publication->check($page['id'], 'en');
            $language = array_find($publication->languages($page['id']), static fn (array $row): bool => 'en' === $row['locale']);
            self::assertNotNull($language);
            $publication->change($page['id'], 'en', ['to' => 'published', 'revision' => $language['version'], 'checkRevision' => $check['checkRevisions']['en']]);
            $expected[] = $page['id'];
        }
        self::assertSame(array_slice($expected, 0, 12), array_column($read(), 'id'));
    }

    public function testPostsAreNeverPromotedToPageChildCards(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'page', 'parent');
        $listing = $this->create($client, 'listing', 'journal', $parent['entryId']);
        $post = $this->create($client, 'post', 'article', $listing['entryId']);

        foreach ([$parent, $post] as $page) {
            $this->state($client, $page['id'], 'en', 'published');
        }
        $db = self::getContainer()->get(Connection::class);
        $db->update('navigation_entry', ['visible' => true], ['id' => $post['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame([], $client->request('GET', '/api/pages/en/parent')->toArray()['children'], 'A draft listing must not promote its published posts into page cards.');
        $this->state($client, $listing['id'], 'en', 'published');
        self::assertSame([$listing['id']], array_column($client->request('GET', '/api/pages/en/parent')->toArray()['children'], 'id'));
    }

    public function testAllLevelsGroupCountsOnlyVisibleEntriesButListingStillShowsPosts(): void
    {
        $client = $this->editor(profile: Profile::Admin);
        $state = $client->request('GET', '/api/admin/structure')->toArray();
        $created = $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => [
            'revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'group',
            'labels'   => ['en' => 'Section', 'de' => 'Bereich', 'fr' => 'Section'], 'parentId' => null, 'visible' => true,
            'newTab'   => false, 'target' => ['type' => 'group', 'value' => ''],
            'address'  => ['enabled' => true, 'mode' => 'overview', 'depth' => 'all_levels'],
        ]]);
        $group = $created->toArray()['selectedId'];
        $journal = $this->create($client, 'listing', 'journal', $group);
        $post = $this->create($client, 'post', 'story', $journal['entryId']);
        $this->state($client, $journal['id'], 'en', 'published');
        $this->state($client, $post['id'], 'en', 'published');
        $overview = $client->request('GET', '/api/pages/en/section')->toArray();
        self::assertSame(1, $overview['total']);
        self::assertSame(['/en/section/journal'], array_column($overview['children'], 'path'));
        self::assertSame(404, $client->request('GET', '/api/pages/en/section?page=2')->getStatusCode());
        $listing = $client->request('GET', '/api/pages/en/section/journal')->toArray();
        self::assertSame(['/en/section/journal/story'], array_column($listing['children'], 'path'));
        self::assertSame(200, $client->request('GET', '/api/pages/en/section/journal/story')->getStatusCode());

        // A hidden page hides itself and the page below it, and nothing that follows.
        $about = $this->create($client, 'page', 'about', $group);
        $pages = [$about, $this->create($client, 'page', 'team', $about['entryId']), $this->create($client, 'page', 'contact', $group)];

        foreach ($pages as $page) {
            $this->state($client, $page['id'], 'en', 'published');
        }
        $paths = static fn (): array => array_column($client->request('GET', '/api/pages/en/section')->toArray()['children'], 'path');
        self::assertSame(['/en/section/journal', '/en/section/about', '/en/section/about/team', '/en/section/contact'], $paths());

        foreach ([[$about, ['/en/section/journal', '/en/section/contact']], [$pages[2], ['/en/section/journal']]] as [$page, $expected]) {
            self::getContainer()->get(Connection::class)->update('navigation_entry', ['visible' => false], ['id' => $page['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            self::assertSame($expected, $paths());
        }
    }

    public function testFormerListingFeedOnlyNamesAPublicCurrentAddress(): void
    {
        $client = $this->editor();
        $journal = $this->create($client, 'listing', 'journal');
        $this->state($client, $journal['id'], 'en', 'published');
        $url = '/api/admin/pages/' . $journal['id'];
        $body = $this->change($client->request('GET', $url)->toArray());

        foreach ($body['translations'] as $index => $row) {
            if ('en' === $row['locale']) {
                $body['translations'][$index]['slug'] = 'today';
            }
        }
        $body['confirmPaths'] = true;
        $saved = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $old = '/api/feed?locale=en&listing=journal';
        $feed = $client->request('GET', $old);
        self::assertSame(200, $feed->getStatusCode());
        self::assertSame('/en/today/feed.xml', $feed->getHeaders()['content-location'][0]);
        self::assertStringContainsString('/en/today/feed.xml', $feed->getContent());
        self::assertArrayNotHasKey('content-location', $client->request('GET', '/api/feed?locale=en&listing=today')->getHeaders());
        $listing = $client->request('GET', $url)->toArray();
        $body = $this->change($listing);
        $body['confirmPaths'] = true;

        foreach ($body['translations'] as $index => $row) {
            if ('en' === $row['locale']) {
                $body['translations'][$index]['slug'] = 'latest';
            }
        }
        self::assertSame(200, $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        self::assertSame('/en/latest/feed.xml', $client->request('GET', $old)->getHeaders()['content-location'][0]);
        $this->state($client, $journal['id'], 'en', 'draft');
        self::assertSame(404, $client->request('GET', $old)->getStatusCode());
        $this->state($client, $journal['id'], 'en', 'published');
        $this->create($client, 'page', 'today');
        self::assertSame(404, $client->request('GET', '/api/feed?locale=en&listing=today')->getStatusCode());
        self::assertSame(200, $client->request('GET', $old)->getStatusCode());

        self::ensureKernelShutdown();
        $disabled = self::createClient([], ['base_uri' => 'https://localhost']);
        self::getContainer()->set(SiteLanguages::class, new SiteLanguages(['de']));
        self::assertSame(404, $disabled->request('GET', $old)->getStatusCode());
    }

    public function testListingFeedByPathKeepsPublicationOrderAndLanguageScope(): void
    {
        $client = $this->editor();
        $journal = $this->create($client, 'listing', 'journal');
        $other = $this->create($client, 'listing', 'other');
        $older = $this->create($client, 'post', 'older', $journal['entryId']);
        $newer = $this->create($client, 'post', 'newer', $journal['entryId']);
        $outside = $this->create($client, 'post', 'outside', $other['entryId']);
        self::getContainer()->get(Connection::class)->update('page', ['published_at' => '2026-02-01 00:00:00'], ['id' => $newer['id']]);

        foreach (['en', 'de'] as $locale) {
            foreach ([$journal, $other, $older, $outside] as $page) {
                $this->state($client, $page['id'], $locale, 'published');
            }
        }
        $this->state($client, $newer['id'], 'en', 'published');

        foreach (['en' => [$newer['id'], $older['id']], 'de' => [$older['id']]] as $locale => $ids) {
            $response = $client->request('GET', '/api/feed?locale=' . $locale . '&listing=journal');
            self::assertSame(200, $response->getStatusCode());
            $xml = new \DOMDocument();
            self::assertTrue($xml->loadXML($response->getContent(), \LIBXML_NONET));
            $xpath = new \DOMXPath($xml);
            $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
            $entries = $xpath->query('/a:feed/a:entry/a:id');
            self::assertInstanceOf(\DOMNodeList::class, $entries);
            $entryIds = [];

            foreach ($entries as $entry) {
                if ($entry instanceof \DOMNode) {
                    $entryIds[] = $entry->textContent;
                }
            }
            self::assertSame(array_map(static fn (string $id): string => 'urn:uuid:' . $id, $ids), $entryIds);
        }
    }

    public function testPostDateDefaultsOnlyOnPublicationOrScheduling(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $this->state($client, $listing['id'], 'en', 'published');

        foreach (['now', 'later', 'manual'] as $slug) {
            $body = $this->body('post', $slug, $listing['entryId']);

            if ('manual' !== $slug) {
                unset($body['publishedAt']);
            }
            $post = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray();
            $url = '/api/admin/pages/' . $post['id'];
            self::assertSame('manual' === $slug ? '2026-01-01T00:00:00+00:00' : null, $post['publishedAt']);
            self::assertSame([], $client->request('GET', $url . '/publication-check?locale=en')->toArray()['blocked']);
            $scheduled = 'later' === $slug;
            $this->state($client, $post['id'], 'en', $scheduled ? 'scheduled' : 'published', $scheduled ? '2031-03-05T12:00:00+02:00' : null);
            $expected = match ($slug) {
                'now'   => '2031-03-04T10:00:00+00:00',
                'later' => '2031-03-05T10:00:00+00:00',
                default => '2026-01-01T00:00:00+00:00',
            };
            self::assertSame($expected, $client->request('GET', $url)->toArray()['publishedAt']);
            $public = $client->request('GET', '/api/pages/en/journal/' . $slug);

            if ($scheduled) {
                self::assertSame(404, $public->getStatusCode());
            } else {
                self::assertSame($expected, $public->toArray()['publishedAt']);
            }
        }
        $posts = $client->request('GET', '/api/admin/pages?type=post')->toArray();
        self::assertSame(['2031-03-05T10:00:00+00:00', '2031-03-04T10:00:00+00:00', '2026-01-01T00:00:00+00:00'], array_column($posts['items'], 'publishedAt'));
    }

    #[TestWith([true, false])]
    #[TestWith([false, false])]
    #[TestWith([true, true])]
    #[TestWith([false, true])]
    public function testOpenEditorKeepsPublicationDate(bool $canPublish, bool $omitDate): void
    {
        $actions = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'structure.read', 'structure.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $post = $this->undatedPost($client);
        $url = '/api/admin/pages/' . $post['id'];
        $change = $this->change($post);

        if ($omitDate) {
            $this->state($client, $post['id'], 'en', 'scheduled', '2031-03-05T10:00:00Z');
            $change = $this->change($client->request('GET', $url)->toArray());
            unset($change['publishedAt']);
        }
        $this->state($client, $post['id'], 'en', 'published');
        self::assertSame($post['version'], $client->request('GET', $url)->toArray()['version']);
        self::assertSame(200, $client->request('GET', '/api/pages/en/journal/story')->getStatusCode());

        if (!$canPublish) {
            $actions = array_values(array_diff($actions, ['page.publish']));
        }
        $save = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $change]);
        self::assertSame(200, $save->getStatusCode(), $save->getContent(false));
        self::assertSame('2031-03-04T10:00:00+00:00', $save->toArray()['publishedAt']);
        self::assertSame(200, $client->request('GET', '/api/pages/en/journal/story')->getStatusCode());
    }

    /** @return iterable<string,array{string,bool,?string}> */
    public static function scheduleChanges(): iterable
    {
        $later = '2031-03-10T10:00:00+00:00';

        yield 'cancel last' => ['cancel', false, null];

        yield 'cancel earliest' => ['cancel', true, $later];

        yield 'withdraw all' => ['withdraw', true, null];

        yield 'trash' => ['trash', false, null];

        yield 'restore old trash with a schedule' => ['restore', false, null];

        yield 'set removes last plan' => ['set', false, null];

        yield 'set removes earliest plan' => ['set', true, $later];

        yield 'remove translation' => ['remove', false, null];

        yield 'remove earliest translation' => ['remove', true, $later];

        yield 'failed promotion' => ['fail', false, null];

        yield 'failed earliest promotion' => ['fail', true, $later];

        yield 'publish before either plan' => ['publish', true, '2031-03-04T10:00:00+00:00'];
    }

    #[DataProvider('scheduleChanges')]
    public function testDateAfterScheduleChange(string $action, bool $second, ?string $expected): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $post = $this->undatedPost($client);
        $id = $post['id'];
        $url = '/api/admin/pages/' . $id;
        $db = self::getContainer()->get(Connection::class);
        $this->state($client, $id, 'de', 'scheduled', '2031-03-04T10:01:00Z');

        if ($second) {
            $this->state($client, $id, 'fr', 'scheduled', '2031-03-10T10:00:00Z');
        }
        $headers = ['Origin' => 'http://localhost'];

        if ('cancel' === $action) {
            $this->state($client, $id, 'de', 'draft');
        } elseif ('publish' === $action) {
            $this->state($client, $id, 'en', 'published');
        } elseif ('set' === $action) {
            // Content sets replace translations directly while the old plans still exist.
            $row = $db->fetchAssociative('SELECT * FROM page WHERE id = ?', [$id]);
            self::assertIsArray($row);
            $page = new V4PageRows($db)->read($row);
            $translations = array_values(array_filter($page->translations, static fn (PageTranslation $text): bool => 'de' !== $text->locale));

            if ([] === $translations) {
                self::fail('The post must keep its English translation.');
            }
            self::getContainer()->get(PageStore::class)->save(new Page(
                $id,
                $page->entryId,
                $translations,
                $page->contents,
                $page->version + 1,
                type: 'post',
                publishedAt: $page->publishedAt,
            ), $page->version);
        } elseif ('remove' === $action) {
            // A scheduled language leaves a page only after its plan has been taken back.
            $this->state($client, $id, 'de', 'draft');
            $change = $this->change($client->request('GET', $url)->toArray());
            unset($change['publishedAt']);
            $change['translations'] = array_values(array_filter($change['translations'], static fn (array $row): bool => 'de' !== $row['locale']));
            $response = $client->request('PUT', $url, ['headers' => $headers, 'json' => $change]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        } elseif ('fail' === $action) {
            $db->update('page_language_state', ['release_plan' => '{}'], ['page_id' => $id, 'locale' => 'de']);
            $clock->advance(60);
            self::assertSame(0, self::getContainer()->get(PagePublication::class)->promoteDue());
            self::assertSame('release_not_permitted', $db->fetchOne('SELECT publish_failure FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'de']));
        } else {
            if ('restore' === $action) {
                $db->update('page', ['trashed' => true], ['id' => $id], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
            }
            $bulk = $client->request('POST', '/api/admin/pages/bulk', ['headers' => $headers, 'json' => ['action' => $action, 'items' => [['id' => $id, 'publicationRevision' => $client->request('GET', $url)->toArray()['publicationRevision'], 'version' => $post['version']]]]])->toArray();
            self::assertTrue($bulk['items'][0]['changed']);
        }
        $current = $client->request('GET', $url)->toArray();
        self::assertSame($expected, $current['publishedAt']);

        if ('trash' === $action) {
            $client->request('POST', $url . '/restore', ['headers' => $headers, 'json' => ['publicationRevision' => $current['publicationRevision'], 'version' => $current['version']]])->toArray();
        }

        if ('publish' !== $action) {
            $this->state($client, $id, 'en', 'published');
        }
        $public = $client->request('GET', '/api/pages/en/journal/story');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame($clock->now()->format(DATE_ATOM), $public->toArray()['publishedAt']);
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function testOmittedDateKeepsDatedDraft(bool $canPublish): void
    {
        $actions = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'structure.read', 'structure.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'story', $listing['entryId']);

        if (!$canPublish) {
            $actions = array_values(array_diff($actions, ['page.publish']));
        }
        $url = '/api/admin/pages/' . $post['id'];
        $change = $this->change($post);
        unset($change['publishedAt']);
        $saved = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $change])->toArray();
        self::assertSame($post['publishedAt'], $saved['publishedAt']);
        $clear = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($saved), 'publishedAt' => null]]);
        self::assertSame($canPublish ? 200 : 403, $clear->getStatusCode());
        self::assertSame($canPublish ? null : $post['publishedAt'], $client->request('GET', $url)->toArray()['publishedAt']);
    }

    public function testPublishedDateMatchingAnotherPlanSurvivesItsCancellation(): void
    {
        $client = $this->editor();
        $post = $this->undatedPost($client);
        $url = '/api/admin/pages/' . $post['id'];
        $date = '2031-03-05T10:00:00+00:00';
        $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($post), 'publishedAt' => $date]])->toArray();
        $this->state($client, $post['id'], 'en', 'published');
        $this->state($client, $post['id'], 'de', 'scheduled', $date);
        $this->state($client, $post['id'], 'de', 'draft');
        self::assertSame($date, $client->request('GET', $url)->toArray()['publishedAt']);
    }

    #[TestWith([false])]
    #[TestWith([true])]
    public function testBulkPublishSurvivesEarlierEditorAndAnotherLanguagePlan(bool $scheduleGerman): void
    {
        $client = $this->editor();
        $post = $this->undatedPost($client);
        $change = $this->change($post);
        $id = $post['id'];
        $headers = ['Origin' => 'http://localhost'];

        if ($scheduleGerman) {
            $this->state($client, $id, 'de', 'scheduled', '2031-03-05T10:00:00Z');
        }
        $row = $client->request('POST', '/api/admin/pages/bulk/publication-check', ['headers' => $headers, 'json' => ['locale' => 'en', 'ids' => [$id]]])->toArray()['items'][0];
        self::assertNull($row['retainedDate']);
        $item = ['id' => $id, 'locale' => 'en', 'version' => $row['check']['pageVersion'], 'revision' => $row['language']['version'], 'checkRevision' => $row['check']['checkRevisions']['en']];
        $publish = static fn (): array => $client->request('POST', '/api/admin/pages/bulk', ['headers' => $headers, 'json' => ['action' => 'publish', 'items' => [$item]]])->toArray()['items'][0];
        self::assertTrue($publish()['changed']);
        self::assertFalse($publish()['changed']);
        $public = '/api/pages/en/journal/story';
        self::assertSame('2031-03-04T10:00:00+00:00', $client->request('GET', $public)->toArray()['publishedAt']);
        $save = $client->request('PUT', '/api/admin/pages/' . $id, ['headers' => $headers, 'json' => $change]);
        self::assertSame(200, $save->getStatusCode(), $save->getContent(false));
        self::assertSame('2031-03-04T10:00:00+00:00', $client->request('GET', $public)->toArray()['publishedAt']);

        if ($scheduleGerman) {
            self::assertSame('scheduled', self::getContainer()->get(Connection::class)->fetchOne('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'de']));
        }
    }

    #[TestWith(['en'])]
    #[TestWith(['de'])]
    public function testPublishNowAdvancesScheduledPostDate(string $scheduledLocale): void
    {
        $client = $this->editor();
        $post = $this->undatedPost($client);
        $this->state($client, $post['id'], $scheduledLocale, 'scheduled', '2031-03-05T10:00:00Z');
        $this->state($client, $post['id'], 'en', 'published');
        $public = $client->request('GET', '/api/pages/en/journal/story');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('2031-03-04T10:00:00+00:00', $public->toArray()['publishedAt']);
    }

    #[TestWith(['plain'])]
    #[TestWith(['cancel'])]
    #[TestWith(['earlier'])]
    public function testSchedulerUsesEffectivePostDate(string $scenario): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $post = $this->undatedPost($client);
        $url = '/api/admin/pages/' . $post['id'];

        if ('plain' !== $scenario) {
            $this->state($client, $post['id'], 'cancel' === $scenario ? 'en' : 'de', 'scheduled', '2031-03-10T10:00:00Z');
        }

        if ('cancel' === $scenario) {
            $this->state($client, $post['id'], 'en', 'draft');
            self::assertNull($client->request('GET', $url)->toArray()['publishedAt']);
        }
        $this->state($client, $post['id'], 'en', 'scheduled', '2031-03-05T10:00:00Z');
        self::assertSame('2031-03-05T10:00:00+00:00', $client->request('GET', $url)->toArray()['publishedAt']);
        $clock->advance(172800);
        self::assertSame(1, self::getContainer()->get(PagePublication::class)->promoteDue());
        $public = $client->request('GET', '/api/pages/en/journal/story');
        self::assertSame(200, $public->getStatusCode());
        self::assertSame('2031-03-05T10:00:00+00:00', $public->toArray()['publishedAt']);
    }

    public function testDashboardCountsTypesLanguagePrecedenceAndUnusedContentsWithinThreeQueries(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $working = $this->create($client, 'post', 'draft-post', $listing['entryId']);
        $live = $this->create($client, 'post', 'live-post', $listing['entryId']);
        $this->state($client, $live['id'], 'en', 'published');
        $mixed = $this->create($client, 'post', 'mixed-post', $listing['entryId']);
        $this->state($client, $mixed['id'], 'en', 'published');
        self::assertSame([$working['id']], array_column($client->request('GET', '/api/admin/pages?type=post&state=draft')->toArray()['items'], 'id'));
        self::assertContains($mixed['id'], array_column($client->request('GET', '/api/admin/pages?type=post&state=draft&language=de')->toArray()['items'], 'id'));
        $post = $this->create($client, 'post', 'article', $listing['entryId']);
        $scheduled = $this->create($client, 'page', 'later');
        $draft = $this->create($client, 'page', 'working');
        $future = $this->create($client, 'page', 'future');
        $this->state($client, $future['id'], 'en', 'published');
        $embargo = $this->create($client, 'post', 'embargo', $listing['entryId']);
        $this->state($client, $embargo['id'], 'en', 'published');
        $trash = $this->create($client, 'post', 'trashed', $listing['entryId']);
        $this->state($client, $listing['id'], 'en', 'published');
        $this->state($client, $listing['id'], 'de', 'scheduled', '2031-03-05T10:00:00Z');
        $this->state($client, $post['id'], 'de', 'published');
        $this->state($client, $scheduled['id'], 'en', 'scheduled', '2031-03-05T10:00:00Z');
        $db = self::getContainer()->get(Connection::class);
        $db->update('page', ['trashed' => true], ['id' => $trash['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);

        // Keep the two title fixtures in the five most recent rows despite the fixed clock.
        foreach ([$listing, $post] as $recentPage) {
            $db->update('page', ['updated_at' => '2031-03-04 10:00:01'], ['id' => $recentPage['id']]);
        }
        $db->update('page_translation', ['title' => 'Deutsch Journal'], ['page_id' => $listing['id'], 'locale' => 'de']);
        $db->update('page_translation', ['title' => 'English Article'], ['page_id' => $post['id'], 'locale' => 'en']);
        $db->delete('page_translation', ['page_id' => $post['id'], 'locale' => 'de']);
        $db->update('page', ['visible_until' => '2031-03-04 10:00:00'], ['id' => $post['id']]);
        $db->update('page', ['visible_until' => '2031-03-04 10:00:00'], ['id' => $draft['id']]);
        $db->update('page', ['visible_until' => '2031-03-04 10:00:00'], ['id' => $scheduled['id']]);
        $db->update('page', ['visible_from' => '2031-03-05 10:00:00'], ['id' => $future['id']]);
        $db->update('page', ['published_at' => '2032-01-01 00:00:00'], ['id' => $embargo['id']]);
        $response = $client->request('GET', '/api/admin/content-summary?locale=de');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $summary = $response->toArray();
        self::assertSame(['published' => 3, 'draft' => 1, 'scheduled' => 2, 'expired' => 0, 'notPlaced' => 1], $summary['pages']);
        $projection = self::getContainer()->get(\App\Core\Content\Infrastructure\Persistence\DashboardSummary::class)->read();
        self::assertNotNull($projection);
        self::assertSame(['published' => 2, 'draft' => 1, 'scheduled' => 1, 'expired' => 1, 'notPlaced' => 0], $projection['posts']);
        self::assertSame($projection['pages'], $summary['pages']);
        self::assertSame(array_column($projection['recent'], 'id'), array_column($summary['recent'], 'id'));
        self::assertSame($projection['posts'], $summary['posts']);

        foreach (['published', 'scheduled', 'expired', 'draft'] as $state) {
            $filtered = $client->request('GET', '/api/admin/pages?type=post&state=' . $state)->toArray();
            self::assertSame($summary['posts'][$state], $filtered['total']);
            self::assertSame(1, $filtered['trashTotal']);
        }
        $recent = array_column($summary['recent'], null, 'id');
        self::assertSame('Deutsch Journal', $recent[$listing['id']]['title']);
        self::assertSame('English Article', $recent[$post['id']]['title']);
        self::assertSame('expired', $recent[$post['id']]['publicationState']);
        $pages = $client->request('GET', '/api/admin/pages?locale=de')->toArray();
        $titles = array_column($pages['items'], 'title', 'id');
        self::assertSame($titles[$listing['id']], $recent[$listing['id']]['title']);
        self::assertSame($titles[$post['id']], $recent[$post['id']]['title']);
        self::assertNotContains($trash['id'], array_column($summary['recent'], 'id'));
        $unused = $client->request('GET', '/api/admin/contents?usage=unused')->toArray();
        self::assertSame($unused['total'], $summary['pages']['notPlaced']);
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $reader = self::getContainer()->get(\App\Core\Content\Infrastructure\Persistence\DashboardSummary::class);
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $counter->queries = 0;
        $reader->read();
        fwrite(STDOUT, "\nN6B_DASHBOARD_QUERIES " . $counter->queries . "\n");
        // A fresh request reads site settings and the two projections, as in the volume contract.
        self::assertSame(3, $counter->queries);
        self::signInAs($client, self::staff('summary-contact@example.invalid', profiles: [Profile::Contact]));
        $denied = $client->request('GET', '/api/admin/content-summary');
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('recent', $denied->getContent(false));
    }

    public function testSitemapListsOnlyAddressableTagArchivesAtThePerListingLanguageThreshold(): void
    {
        $client = $this->editor();
        $before = $client->request('GET', '/api/sitemap')->toArray()['items'];
        $listing = $this->create($client, 'listing', 'journal');
        $other = $this->create($client, 'listing', 'other');
        $db = self::getContainer()->get(Connection::class);
        $writer = self::getContainer()->get(\App\Core\Content\Application\TrustedPageWriter::class);
        $smallTag = self::getContainer()->get(WriteTaxonomy::class)->save('tags', null, ['translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => 'Small', 'slug' => 'small'], ['en', 'de', 'fr'])]);

        foreach (['en', 'de', 'fr'] as $locale) {
            $writer->language($listing['id'], $locale);
            $writer->language($other['id'], $locale);
        }

        for ($i = 1; $i <= 3; ++$i) {
            $post = $this->create($client, 'post', 'entry-' . $i, $listing['entryId']);

            foreach ($i < 3 ? ['en', 'de', 'fr'] : ['en', 'de'] as $locale) {
                $writer->language($post['id'], $locale);
            }

            if ($i < 3) {
                $db->insert('page_tag', ['page_id' => $post['id'], 'term_id' => $smallTag]);
                $outside = $this->create($client, 'post', 'outside-' . $i, $other['entryId']);
                $writer->language($outside['id'], 'en');
            }
        }
        $map = $client->request('GET', '/api/sitemap')->toArray()['items'];
        $paths = array_column($map, 'path');

        foreach ($before as $entry) {
            self::assertContains($entry, $map, 'Existing homes, pages and alternates are unchanged.');
        }
        $expected = [['locale' => 'de', 'path' => '/de/journal/tag/guides'], ['locale' => 'en', 'path' => '/en/journal/tag/guides']];

        foreach ($expected as $alternate) {
            $entry = array_find($map, static fn (array $row): bool => $row['path'] === $alternate['path']);
            self::assertNotNull($entry);
            self::assertSame($expected, $entry['alternates']);
            $archive = $client->request('GET', '/api/pages' . $alternate['path'])->toArray();
            self::assertFalse($archive['seo']['noindex']);
            self::assertSame($expected, $archive['seo']['alternates']);
            self::assertSame(['de', 'en', 'fr'], array_column($archive['tag']['alternates'], 'locale'));
        }
        self::assertNotContains('/fr/journal/tag/guides', $paths);
        self::assertNotContains('/en/other/tag/guides', $paths);
        self::assertSame([], array_values(array_filter($paths, static fn (string $path): bool => str_contains($path, '/tag/small') || str_contains($path, '/category/'))));
        $small = $client->request('GET', '/api/pages/en/journal/tag/small')->toArray();
        self::assertSame(2, $small['total']);
        self::assertTrue($small['seo']['noindex']);
        self::assertNull($small['seo']['canonicalPath']);
        self::assertSame([], $small['seo']['alternates']);
        self::assertSame(['/de/journal/tag/small', '/en/journal/tag/small', '/fr/journal/tag/small'], array_column($small['tag']['alternates'], 'path'));
        $schemas = self::getContainer()->get(OpenApiFactoryInterface::class)()->getComponents()->getSchemas();
        self::assertNotNull($schemas);
        $schema = $schemas['PublishedPageV4'];
        self::assertSame([], array_diff(array_keys($small), array_keys($schema['properties'])), 'The small archive has no undocumented answer fields.');
        self::assertSame(['string', 'null'], $schema['properties']['seo']['properties']['canonicalPath']['type']);
        self::assertSame(['object', 'null'], $schema['properties']['tag']['type']);
        self::assertSame(['alternates'], $schema['properties']['tag']['required']);
        self::assertSame($schema['properties']['seo']['properties']['alternates'], $schema['properties']['tag']['properties']['alternates']);
        $french = $client->request('GET', '/api/pages/fr/journal/tag/guides')->toArray();
        // The first locale in the count rows has three posts. French has only two.
        self::assertSame(2, $french['total']);
        self::assertTrue($french['seo']['noindex']);
        $topics = $client->request('GET', '/api/pages/en/journal')->toArray()['topics'];
        $guides = array_find($topics, static fn (array $topic): bool => 'guides' === $topic['path']);
        self::assertNotNull($guides);
        self::assertSame(3, $guides['count']);

        // A real page at an archive address wins, exactly as the public page resolver does.
        $collision = $this->create($client, 'page', 'guides', $listing['entryId']);
        $db->update('page_path', ['path' => 'journal/tag/guides', 'path_key' => hash('sha256', 'journal/tag/guides')], ['page_id' => $collision['id'], 'locale' => 'en']);
        $writer->language($collision['id'], 'en');
        $colliding = array_values(array_filter($client->request('GET', '/api/sitemap')->toArray()['items'], static fn (array $entry): bool => '/de/journal/tag/guides' === $entry['path']));
        self::assertSame([['locale' => 'de', 'path' => '/de/journal/tag/guides']], $colliding[0]['alternates']);
    }

    public function testNestedExplicitMembersGiveSitemapArchivesTheTopicBarCounts(): void
    {
        $client = $this->editor();
        $parent = $this->create($client, 'listing', 'parent');
        $nested = $this->create($client, 'listing', 'nested', $parent['entryId']);
        $outside = $this->create($client, 'listing', 'outside');
        $writer = self::getContainer()->get(\App\Core\Content\Application\TrustedPageWriter::class);
        $db = self::getContainer()->get(Connection::class);
        $members = [];

        foreach (['en', 'de'] as $locale) {
            $writer->language($parent['id'], $locale);
        }

        foreach (['en', 'de', 'fr'] as $locale) {
            $writer->language($nested['id'], $locale);
        }

        for ($i = 0; $i < 3; ++$i) {
            $post = $this->create($client, 'post', 'member-' . $i, $outside['entryId']);
            $members[] = $post['id'];

            foreach ($i < 2 ? ['en', 'de', 'fr'] : ['en', 'de'] as $locale) {
                $writer->language($post['id'], $locale);
            }
        }
        $db->update('page', ['members' => json_encode($members, \JSON_THROW_ON_ERROR)], ['id' => $nested['id']]);
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->beginCapture();
        $paths = array_column($client->request('GET', '/api/sitemap')->toArray()['items'], 'path');
        $statements = array_values(array_filter($counter->endCapture(), static fn (array $statement): bool => str_starts_with($statement['sql'], 'WITH eligible AS (')));
        self::assertCount(1, $statements);
        $statement = array_first($statements);
        self::assertNotNull($statement);
        $member = array_first($members);
        self::assertIsString($member);
        // Each explicit member is bound once for the child and once for its parent, independent of language count.
        self::assertSame(2, count(array_filter($statement['params'], static fn (mixed $value): bool => $value === $member)));

        foreach (['en', 'de', 'fr'] as $locale) {
            foreach (['parent', 'parent/nested'] as $path) {
                if ('fr' === $locale && 'parent' === $path) {
                    self::assertNotContains('/fr/parent/tag/guides', $paths);

                    continue;
                }
                $topics = $client->request('GET', '/api/pages/' . $locale . '/' . $path)->toArray()['topics'];
                $guides = array_find($topics, static fn (array $topic): bool => 'guides' === $topic['path']);
                self::assertNotNull($guides);
                self::assertSame('fr' === $locale ? 2 : 3, $guides['count']);
                self::assertSame($guides['count'] >= 3, in_array('/' . $locale . '/' . $path . '/tag/guides', $paths, true));
            }
        }
    }

    public function testNewsListingKeepsItsCreationTypeAndRefusesATypeChange(): void
    {
        $client = $this->editor();
        $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->body('listing', 'news'), 'listingType' => 'news']]);
        self::assertSame(201, $response->getStatusCode());
        $listing = $response->toArray();
        self::assertSame('news', $listing['listingType']);
        $before = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT * FROM page WHERE id = ?', [$listing['id']]);
        $rejected = $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($listing), 'listingType' => 'blog']]);
        self::assertSame(422, $rejected->getStatusCode());
        self::assertSame('listingType', $rejected->toArray(false)['violations'][0]['field']);
        self::assertSame($before, self::getContainer()->get(Connection::class)->fetchAssociative('SELECT * FROM page WHERE id = ?', [$listing['id']]));
    }

    public function testPublishedLanguagesSchedulingWithdrawalAndModuleGateReachEveryChannel(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'testing', $listing['entryId']);

        foreach (['en', 'de', 'fr'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
        }

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $post['id'], $locale, 'published');
        }
        $public = $client->request('GET', '/api/pages/en/journal/testing')->toArray();
        self::assertSame('post', $public['type']);
        self::assertSame(['/en/journal', '/en/journal/testing'], array_column($public['breadcrumbs'], 'path'));
        self::assertNotNull($public['publishedAt']);
        self::assertCount(1, $public['contents']);
        self::assertSame(['de', 'en'], array_column($public['seo']['alternates'], 'locale'));
        self::assertStringNotContainsString('PRIVATE-POST-BODY', json_encode($public, \JSON_THROW_ON_ERROR));
        $this->assertChannels($client, $post['id'], 'en', true);
        $this->assertChannels($client, $post['id'], 'de', true);
        $this->assertChannels($client, $post['id'], 'fr', false);
        $archive = $client->request('GET', '/api/pages/en/journal/tag/guides')->toArray();
        self::assertTrue($archive['seo']['noindex']);
        self::assertNull($archive['seo']['canonicalPath']);
        self::assertSame([], $archive['seo']['alternates']);
        self::assertSame(['de', 'en'], array_column($archive['tag']['alternates'], 'locale'));
        self::assertSame([1, 1], array_column($archive['topics'], 'count'));
        self::assertSame(['en', 'en'], array_column($archive['topics'], 'locale'));
        self::assertSame(404, $client->request('GET', '/api/pages/fr/journal/tag/guides')->getStatusCode());
        $this->state($client, $post['id'], 'fr', 'scheduled', '2031-03-04T11:00:00Z');
        $this->assertChannels($client, $post['id'], 'fr', false);
        $clock->advance(3600);
        self::assertSame(1, self::getContainer()->get(PagePublication::class)->promoteDue());
        $this->assertChannels($client, $post['id'], 'fr', true);
        $db = self::getContainer()->get(Connection::class);
        $db->update('page', ['published_at' => '2031-03-04 12:00:00'], ['id' => $post['id']]);
        $this->assertChannels($client, $post['id'], 'en', false);
        $clock->advance(3600);
        $this->assertChannels($client, $post['id'], 'en', true);
        $etag = $client->request('GET', '/api/posts?locale=en')->getHeaders()['etag'][0];
        $this->state($client, $post['id'], 'en', 'draft');
        $this->assertChannels($client, $post['id'], 'en', false);
        self::assertSame(200, $client->request('GET', '/api/posts?locale=en', ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        $this->assertChannels($client, $post['id'], 'de', true);
        self::assertSame(['page', 'post', 'listing'], $client->request('GET', '/api/admin/pages/choices')->toArray()['pageTypes']);
        self::getContainer()->get(ModuleStates::class)->save('blog', false);
        self::assertSame(['page'], $client->request('GET', '/api/admin/pages/choices')->toArray()['pageTypes']);

        foreach (['/api/pages/de/journal', '/api/pages/de/journal/testing', '/api/posts', '/api/categories', '/api/tags', '/api/feed'] as $path) {
            self::assertSame(404, $client->request('GET', $path)->getStatusCode(), $path);
        }
        self::assertSame(200, $client->request('GET', '/api/pages/en/references')->getStatusCode());
        self::assertSame([], array_filter(array_column($client->request('GET', '/api/sitemap')->toArray()['items'], 'path'), static fn (string $path): bool => str_contains($path, '/journal')));
        self::assertStringNotContainsString('/journal', $client->request('GET', '/api/navigation')->getContent());

        foreach (['post', 'listing'] as $type) {
            $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->body($type, 'off', $listing['entryId'])]);
            self::assertSame(422, $response->getStatusCode());
        }

        foreach ([$post, $listing] as $owned) {
            $before = $db->fetchAssociative('SELECT * FROM page WHERE id = ?', [$owned['id']]);
            $response = $client->request('PUT', '/api/admin/pages/' . $owned['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->change($owned)]);
            self::assertSame(422, $response->getStatusCode());
            self::assertContains(['field' => 'type', 'propertyPath' => 'type', 'code' => 'unavailable', 'message' => 'unavailable'], $response->toArray(false)['violations']);
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM page WHERE id = ?', [$owned['id']]));
        }
        $core = $this->create($client, 'page', 'after-blog-off');
        $this->state($client, $core['id'], 'en', 'published');
        self::assertSame(200, $client->request('GET', '/api/pages/en/after-blog-off')->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save('blog', true);
        $this->assertChannels($client, $post['id'], 'de', true);
    }

    public function testListingPagingCanonicalFiltersAndTermsRefusal(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $this->state($client, $listing['id'], 'en', 'published');
        $emptyListing = $client->request('GET', '/api/pages/en/journal')->toArray();
        self::assertSame([], $emptyListing['children']);
        self::assertArrayNotHasKey('mode', $emptyListing);
        self::assertArrayNotHasKey('depth', $emptyListing);
        self::assertArrayNotHasKey('redirectTo', $emptyListing);
        self::assertSame(404, $client->request('GET', '/api/pages/en/journal?page=2')->getStatusCode());

        foreach (['page', 'listing'] as $type) {
            foreach (['categoryIds', 'tagIds', 'newTags'] as $field) {
                $body = [...$this->body($type, 'bad'), $field => []];
                $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
                self::assertSame(422, $response->getStatusCode());
                self::assertSame($field, $response->toArray(false)['violations'][0]['field']);
            }
        }
        $last = null;

        for ($i = 1; $i <= 21; ++$i) {
            $post = $this->create($client, 'post', 'entry-' . $i, $listing['entryId']);
            self::getContainer()->get(Connection::class)->update('page', ['published_at' => '2026-01-' . str_pad((string) $i, 2, '0', STR_PAD_LEFT) . ' 00:00:00'], ['id' => $post['id']]);
            $publication = self::getContainer()->get(PagePublication::class);
            $check = $publication->check($post['id'], 'en');
            $state = array_find($publication->languages($post['id']), static fn (array $row): bool => 'en' === $row['locale']);
            self::assertNotNull($state);
            // Fixture publication uses the application boundary; the first test exercises the HTTP transitions.
            $publication->change($post['id'], 'en', ['to' => 'published', 'revision' => $state['version'], 'checkRevision' => $check['checkRevisions']['en']]);
            $last = $post['id'];
        }
        $first = $client->request('GET', '/api/pages/en/journal')->toArray();
        self::assertCount(20, $first['children']);
        self::assertSame($last, $first['children'][0]['id']);
        self::assertSame('/en/journal?page=2', $first['seo']['nextPath']);
        $second = $client->request('GET', '/api/pages/en/journal?page=2')->toArray();
        self::assertSame('/en/journal?page=2', $second['seo']['canonicalPath']);
        self::assertSame('/en/journal', $second['seo']['previousPath']);
        self::assertNull($second['seo']['nextPath']);
        self::assertCount(1, $second['children']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/journal?page=3')->getStatusCode());
        self::assertSame(21, $client->request('GET', '/api/posts?locale=en&listing=journal')->toArray()['total']);
        self::assertSame(21, $client->request('GET', '/api/posts?locale=en&tag=guides')->toArray()['total']);
        self::assertSame(21, $client->request('GET', '/api/posts?locale=en&category=testing')->toArray()['total']);
        self::assertSame(21, $client->request('GET', '/api/categories?locale=en')->toArray()['items'][0]['count']);
        self::assertCount(20, $client->request('GET', '/api/pages/en/journal/tag/guides')->toArray()['children']);
        self::assertCount(20, $client->request('GET', '/api/pages/en/journal/category/testing')->toArray()['children']);
        self::assertSame(21, $client->request('GET', '/api/tags?locale=en')->toArray()['items'][0]['count']);
        self::assertSame(0, $client->request('GET', '/api/posts?locale=fr')->toArray()['total']);
        self::assertSame($client->request('GET', '/api/pages/en/references')->toArray(), $client->request('GET', '/api/pages/en/references?page=999')->toArray());
    }

    public function testOnlyDistinctActivePostsCanBeSelectedAndDeletionPrunesTheStoredOrder(): void
    {
        $client = $this->editor(profile: Profile::Admin);
        $listing = $this->create($client, 'listing', 'selection');
        $page = $this->create($client, 'page', 'ordinary');
        $one = $this->create($client, 'post', 'first', $listing['entryId']);
        $two = $this->create($client, 'post', 'second', $listing['entryId']);
        $headers = ['Origin' => 'http://localhost'];
        $path = '/api/admin/pages/' . $listing['id'];
        $change = $this->change($listing);
        $order = [$two['id'], $one['id']];
        $tooMany = array_map(static fn (): string => Uuid::v7()->toRfc4122(), range(1, 1001));

        foreach ([
            [[$listing['id']], 'unavailable'],
            [[$page['id']], 'unavailable'],
            [[$one['id'], $one['id']], 'invalid'],
            [$tooMany, 'invalid'],
        ] as [$members, $reason]) {
            $response = $client->request('PUT', $path, ['headers' => $headers, 'json' => [...$change, 'members' => $members]]);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame('members', $response->toArray(false)['violations'][0]['field']);
            self::assertSame($reason, $response->toArray(false)['violations'][0]['code']);
        }

        foreach ([$one, $page] as $target) {
            self::assertSame(422, $client->request('PUT', '/api/admin/pages/' . $target['id'], ['headers' => $headers, 'json' => [...$this->change($target), 'members' => []]])->getStatusCode());
        }
        $saved = $client->request('PUT', $path, ['headers' => $headers, 'json' => [...$change, 'members' => $order]])->toArray();
        self::assertSame($order, $saved['members']);
        self::assertSame($order, $client->request('GET', $path)->toArray()['members']);
        $postPath = '/api/admin/pages/' . $two['id'];
        self::assertSame(200, $client->request('POST', $postPath . '/trash', ['headers' => $headers, 'json' => ['publicationRevision' => $two['publicationRevision'], 'version' => $two['version']]])->getStatusCode());
        self::assertSame($order, $client->request('GET', $path)->toArray()['members']);
        self::assertSame(422, $client->request('PUT', $path, ['headers' => $headers, 'json' => [...$this->change($saved), 'members' => $order]])->getStatusCode());
        self::assertSame(200, $client->request('DELETE', $postPath, ['headers' => $headers, 'json' => ['publicationRevision' => $two['publicationRevision'], 'version' => $two['version'] + 1]])->getStatusCode());
        $remaining = $client->request('GET', $path)->toArray();
        self::assertSame([$one['id']], $remaining['members']);
        self::assertSame(422, $client->request('PUT', $path, ['headers' => $headers, 'json' => [...$this->change($remaining), 'members' => $order]])->getStatusCode());
        self::assertSame([], $client->request('PUT', $path, ['headers' => $headers, 'json' => [...$this->change($remaining), 'members' => []]])->toArray()['members']);
    }

    public function testArticleCategoriesNeverFallBackToAnotherLanguage(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'article', $listing['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $db->delete('blog_term_translation', ['term_id' => $this->categoryId, 'locale' => 'de']);

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
            $this->state($client, $post['id'], $locale, 'published');
        }
        $english = $client->request('GET', '/api/pages/en/journal/article')->toArray();
        self::assertSame(['Testing'], array_column($english['categories'], 'name'));
        self::assertSame('/en/journal', $english['listingPath']);
        self::assertSame([], $client->request('GET', '/api/pages/de/journal/article')->toArray()['categories']);
    }

    public function testPublishedDateTermsAndMembershipNeedPublishAndRefusedSavesAreAtomic(): void
    {
        $actions = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'structure.read', 'structure.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $listing = $this->create($client, 'listing', 'journal');
        $other = $this->create($client, 'listing', 'other');
        $post = $this->create($client, 'post', 'entry', $listing['entryId']);
        $this->state($client, $post['id'], 'en', 'published');
        $this->state($client, $other['id'], 'en', 'published');
        $db = self::getContainer()->get(Connection::class);
        $taxonomy = self::getContainer()->get(TaxonomyRepository::class);
        self::assertSame([$post['id'] => $post['version']], $taxonomy->members(TaxonomyType::Category, $this->categoryId));
        $before = $db->fetchAllAssociative('SELECT * FROM page ORDER BY id');
        $tags = $db->fetchAllAssociative('SELECT * FROM page_tag ORDER BY page_id,term_id');
        $actions = array_values(array_diff($actions, ['page.publish']));

        foreach ([['publishedAt' => '2026-02-01T00:00:00Z'], ['categoryIds' => []], ['tagIds' => []], ['newTags' => ['Forbidden new tag']]] as $delta) {
            $response = $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($post), ...$delta]]);
            self::assertSame(403, $response->getStatusCode());
            self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page ORDER BY id'));
            self::assertSame($tags, $db->fetchAllAssociative('SELECT * FROM page_tag ORDER BY page_id,term_id'));
        }
        $response = $client->request('PUT', '/api/admin/pages/' . $other['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($other), 'members' => [$post['id']]]]);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page ORDER BY id'));
        $treeBefore = $db->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        $revision = $client->request('GET', '/api/admin/structure')->toArray()['revision'];
        $move = ['revision' => $revision, 'parentId' => $other['entryId'], 'beforeId' => null, 'confirmPaths' => true];
        self::assertSame(403, $client->request('POST', '/api/admin/structure/' . $post['entryId'] . '/move', ['headers' => ['Origin' => 'http://localhost'], 'json' => $move])->getStatusCode());
        self::assertSame($treeBefore, $db->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        $actions[] = 'page.publish';
        $assigned = $client->request('PUT', '/api/admin/pages/' . $other['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($other), 'members' => [$post['id']]]]);
        self::assertSame(200, $assigned->getStatusCode(), $assigned->getContent(false));
        $taxonomy->reassign(TaxonomyType::Category, $this->categoryId, null);
        self::assertSame([], $taxonomy->members(TaxonomyType::Category, $this->categoryId));
        self::assertSame($post['version'] + 1, (int) $db->fetchOne('SELECT version FROM page WHERE id = ?', [$post['id']]));
        self::assertSame('published', $db->fetchOne('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$post['id'], 'en']));
    }

    public function testListingTopicsUseItsChildrenMembersAndPublishedSubListingsPerLanguage(): void
    {
        $client = $this->editor();
        $journal = $this->create($client, 'listing', 'journal');
        $other = $this->create($client, 'listing', 'other');
        $nested = $this->create($client, 'listing', 'nested', $journal['entryId']);
        $one = $this->create($client, 'post', 'one', $journal['entryId']);
        $two = $this->create($client, 'post', 'two', $other['entryId']);
        $three = $this->create($client, 'post', 'three', $other['entryId']);
        $db = self::getContainer()->get(Connection::class);
        $outside = self::getContainer()->get(WriteTaxonomy::class)->save('tags', null, ['translations' => [['locale' => 'en', 'name' => 'Outside', 'slug' => 'outside']]]);
        $db->delete('page_tag', ['page_id' => $three['id']]);
        $db->insert('page_tag', ['page_id' => $three['id'], 'term_id' => $outside]);
        $db->update('page', ['members' => json_encode([$two['id']], \JSON_THROW_ON_ERROR)], ['id' => $nested['id']]);

        foreach ([$journal, $other, $one, $two, $three] as $page) {
            foreach (['en', 'de'] as $locale) {
                $this->state($client, $page['id'], $locale, 'published');
            }
        }
        $this->state($client, $nested['id'], 'en', 'published');
        self::assertInstanceOf(ContentV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();
        $counter->beginCapture();
        $en = $client->request('GET', '/api/pages/en/journal')->toArray();
        $topicQueries = array_values(array_filter($counter->endCapture(), static fn (array $query): bool => str_contains($query['sql'], 'WITH eligible AS')));
        self::assertCount(1, $topicQueries);
        // Counting unused languages multiplies the work over the listing's entire member set.
        self::assertContains('en', $topicQueries[0]['params']);
        self::assertNotContains('de', $topicQueries[0]['params']);
        self::assertSame(2, $en['total']);
        self::assertSame([2, 2], array_column($en['topics'], 'count'));
        self::assertSame(['category', 'tag'], array_column($en['topics'], 'kind'));
        self::assertSame(1, $client->request('GET', '/api/pages/de/journal')->toArray()['topics'][0]['count']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/journal/tag/outside')->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/pages/en/other/tag/outside')->toArray()['total']);
        self::assertSame(3, $client->request('GET', '/api/categories?locale=en')->toArray()['items'][0]['count']);
        $db->update('blog_term_translation', ['slug' => 'pruefen'], ['term_id' => $this->categoryId, 'locale' => 'de']);
        self::assertContains(['locale' => 'de', 'path' => '/de/journal/category/pruefen'], $client->request('GET', '/api/pages/en/journal/category/testing')->toArray()['seo']['alternates']);
        $db->update('blog_term_translation', ['slug' => 'testing'], ['term_id' => $this->categoryId, 'locale' => 'de']);
        $leaf = self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['parentId' => $this->categoryId, 'translations' => [['locale' => 'en', 'name' => 'Leaf', 'slug' => 'leaf']]]);
        $db->delete('page_category', ['page_id' => $one['id']]);
        $db->insert('page_category', ['page_id' => $one['id'], 'term_id' => $leaf]);
        $counter->beginCapture();
        $topic = $client->request('GET', '/api/pages/en/journal/category/testing')->toArray();
        $topicQueries = array_values(array_filter($counter->endCapture(), static fn (array $query): bool => str_contains($query['sql'], 'WITH eligible AS')));
        self::assertCount(1, $topicQueries);
        self::assertContains('en', $topicQueries[0]['params']);
        self::assertNotContains('de', $topicQueries[0]['params']);
        self::assertSame(2, $topic['total']);
        self::assertSame([['locale' => 'en', 'path' => '/en/journal/category/testing']], $topic['seo']['alternates']);
        self::assertSame(404, $client->request('GET', '/api/pages/de/journal/category/testing')->getStatusCode());
        self::assertSame(1, array_find($topic['topics'], static fn (array $term): bool => $term['id'] === $leaf)['count']);
        self::assertSame(1, $client->request('GET', '/api/pages/en/journal/category/testing/leaf')->toArray()['total']);
        self::assertSame([['locale' => 'en', 'path' => '/en/journal/category/testing/leaf']], $client->request('GET', '/api/pages/en/journal/category/testing/leaf')->toArray()['seo']['alternates']);
        $db->update('blog_term_translation', ['slug' => 'pruefen'], ['term_id' => $this->categoryId, 'locale' => 'de']);
        self::assertSame([['locale' => 'en', 'path' => '/en/journal/category/testing']], $client->request('GET', '/api/pages/en/journal/category/testing')->toArray()['seo']['alternates']);
        $db->update('blog_term_translation', ['slug' => 'testing'], ['term_id' => $this->categoryId, 'locale' => 'de']);
        // A post assigned to both the ancestor and the child still appears once.
        $db->insert('page_category', ['page_id' => $one['id'], 'term_id' => $this->categoryId]);
        $parentArchive = $client->request('GET', '/api/pages/en/journal/category/testing')->toArray();
        self::assertSame(2, $parentArchive['total']);
        self::assertEqualsCanonicalizing([$one['id'], $two['id']], array_column($parentArchive['children'], 'id'));
        self::assertSame(3, $client->request('GET', '/api/posts?locale=en&category=testing')->toArray()['total']);
        $db->delete('page_category', ['page_id' => $one['id'], 'term_id' => $this->categoryId]);
        self::assertSame('testing/leaf', $client->request('GET', '/api/pages/en/journal/one')->toArray()['categories'][0]['path']);
        // Restore the flat fixture before testing the German membership changes.
        $db->delete('page_category', ['page_id' => $one['id']]);
        $db->insert('page_category', ['page_id' => $one['id'], 'term_id' => $this->categoryId]);
        $db->update('page', ['include_sub_listings' => false, 'members' => json_encode([$two['id'], $one['id']], \JSON_THROW_ON_ERROR)], ['id' => $journal['id']], ['include_sub_listings' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame(2, $client->request('GET', '/api/pages/de/journal/category/testing')->toArray()['total']);
        $db->update('page', ['members' => '[]'], ['id' => $journal['id']]);
        self::assertSame(1, $client->request('GET', '/api/pages/en/journal/tag/guides')->toArray()['total']);
        // A post keeps its own publication when its parent listing is withdrawn.
        $db->update('page', ['members' => json_encode([$two['id'], $one['id']], \JSON_THROW_ON_ERROR)], ['id' => $nested['id']]);
        self::assertSame('/en/journal', $client->request('GET', '/api/pages/en/journal/one')->toArray()['listingPath']);
        $this->state($client, $journal['id'], 'en', 'draft');
        self::assertSame('/en/journal/nested', $client->request('GET', '/api/pages/en/journal/one')->toArray()['listingPath']);
        self::assertSame('/de/journal', $client->request('GET', '/api/pages/de/journal/one')->toArray()['listingPath']);
        $db->update('page', ['members' => json_encode([$two['id']], \JSON_THROW_ON_ERROR)], ['id' => $nested['id']]);
        $post = $client->request('GET', '/api/pages/en/journal/one')->toArray();
        self::assertNull($post['listingPath']);
        self::assertSame('Guides', $post['tags'][0]['name']);
        $db->update('page', ['members' => json_encode([$one['id']], \JSON_THROW_ON_ERROR)], ['id' => $other['id']]);
        self::assertSame('/en/other', $client->request('GET', '/api/pages/en/journal/one')->toArray()['listingPath']);
        self::assertSame(200, $client->request('GET', '/api/admin/page-edit/page/' . $one['id'])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/page-edit/page/' . $journal['id'])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/page-edit/page/' . $client->request('GET', '/api/pages/en/')->toArray()['id'])->getStatusCode());
    }

    public function testFormerListingAddressesRedirectCategoryAndTagArchives(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'former-journal');
        $post = $this->create($client, 'post', 'former-entry', $listing['entryId']);

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
            $this->state($client, $post['id'], $locale, 'published');
        }
        $body = $this->change($listing);

        foreach ($body['translations'] as &$translation) {
            $translation['slug'] = 'current-journal';
        }
        unset($translation);
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$body, 'confirmPaths' => true]])->getStatusCode());

        foreach (['en', 'de'] as $locale) {
            foreach (['category/testing', 'tag/guides'] as $archive) {
                $redirect = $client->request('GET', '/api/pages/' . $locale . '/former-journal/' . $archive);
                self::assertSame(200, $redirect->getStatusCode(), $redirect->getContent(false));
                self::assertSame('/' . $locale . '/current-journal/' . $archive, $redirect->toArray()['redirectTo']);
                self::assertSame([], $redirect->toArray()['contents']);
                $kernel = self::$kernel;
                self::assertInstanceOf(ContentV4Kernel::class, $kernel);
                $counter = $kernel->queryCounter();
                $reader = self::getContainer()->get(PageReader::class);
                // Module states are read once per request (kernel.reset); the reader is measured like a new request.
                self::getContainer()->get(DoctrineModuleStates::class)->reset();
                $counter->queries = 0;
                $bounded = $reader->byPath($locale, 'former-journal/' . $archive);
                self::assertSame(15, $counter->queries, 'Former listing archive redirect query count.');
                self::assertSame('/' . $locale . '/current-journal/' . $archive, $bounded?->redirectTo);
            }
        }
    }

    public function testParentArchiveWithoutATranslatedAssignedChildIsAbsentFromLanguageLinks(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'empty-translation');
        $post = $this->create($client, 'post', 'only-child', $listing['entryId']);
        $leaf = self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['parentId' => $this->categoryId, 'translations' => [['locale' => 'en', 'name' => 'Child', 'slug' => 'child']]]);
        $db = self::getContainer()->get(Connection::class);
        $db->delete('page_category', ['page_id' => $post['id']]);
        $db->insert('page_category', ['page_id' => $post['id'], 'term_id' => $leaf]);

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
            $this->state($client, $post['id'], $locale, 'published');
        }
        $archive = $client->request('GET', '/api/pages/en/empty-translation/category/testing')->toArray();
        self::assertSame([['locale' => 'en', 'path' => '/en/empty-translation/category/testing']], $archive['seo']['alternates']);
        self::assertSame(404, $client->request('GET', '/api/pages/de/empty-translation/category/testing')->getStatusCode());
        $german = $client->request('GET', '/api/pages/de/empty-translation')->toArray();
        self::assertSame([], array_values(array_filter($german['topics'], static fn (array $topic): bool => 'category' === $topic['kind'])));
    }

    public function testNavigationDefaultsAndPublishedLabelsAndGroupArchives(): void
    {
        $client = $this->editor();
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'entry', $listing['entryId']);

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $listing['id'], $locale, 'published');
            $this->state($client, $post['id'], $locale, 'published');
        }
        $navigation = $client->request('GET', '/api/navigation')->toArray();
        $entry = array_find($navigation['items'], static fn (array $item): bool => in_array('/en/journal', $item['paths'] ?? [], true));
        self::assertNotNull($entry);
        self::assertEqualsCanonicalizing(['de', 'en'], array_keys($entry['labels']));
        self::assertSame([], $entry['children']);
        $db = self::getContainer()->get(Connection::class);
        self::assertFalse(\App\Core\Content\Infrastructure\Persistence\EditorReads::flag($db->fetchOne('SELECT visible FROM navigation_entry WHERE id = ?', [$post['entryId']])));
        // An operator may opt an individual post into the menu.
        $db->update('navigation_entry', ['visible' => true], ['id' => $post['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $navigation = $client->request('GET', '/api/navigation')->toArray();
        $entry = array_find($navigation['items'], static fn (array $item): bool => in_array('/en/journal', $item['paths'] ?? [], true));
        self::assertEqualsCanonicalizing(['de', 'en'], array_keys($entry['children'][0]['labels']));
        $group = Uuid::v7()->toRfc4122();
        self::getContainer()->get(\App\Core\Shared\Application\Trees::class)->insertChild('nav:main', $group, null);
        $db->insert('navigation_entry', ['id' => $group, 'labels' => '{"en":"Services","de":"Dienste","fr":"Services"}', 'target_type' => 'group', 'target_value' => '', 'address' => json_encode(['enabled' => true, 'slugs' => array_fill_keys(['en', 'de', 'fr'], ['slug' => 'services', 'automatic' => false]), 'mode' => 'overview', 'depth' => 'all_levels'], \JSON_THROW_ON_ERROR), 'visible' => true, 'new_tab' => false], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN, 'new_tab' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::getContainer()->get(\App\Core\Shared\Application\Trees::class)->moveSubtree('nav:main', $listing['entryId'], $group, null);
        self::getContainer()->get(\App\Core\Content\Application\PagePaths::class)->rebuildRoot('nav:main');
        self::assertSame(200, $client->request('GET', '/api/pages/en/services')->getStatusCode());
        $team = $this->create($client, 'page', 'team', $group);

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $team['id'], $locale, 'published');
            $page = $client->request('GET', '/api/pages/' . $locale . '/services/team')->toArray();
            self::assertSame(['en' === $locale ? 'Services' : 'Dienste', 'Public team'], array_column($page['breadcrumbs'], 'name'));
            self::assertSame(['/' . $locale . '/services', '/' . $locale . '/services/team'], array_column($page['breadcrumbs'], 'path'));
            self::assertSame(200, $client->request('GET', '/api/pages/' . $locale . '/services')->getStatusCode());
        }
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->queries = 0;
        $counter->beginCapture();
        self::getContainer()->get(PageReader::class)->byPath('en', 'services/team');
        $statements = $counter->endCapture();
        fwrite(STDOUT, "\nN6B_LEAF_PAGE_QUERIES " . $counter->queries . "\n");
        self::assertSame(4, $counter->queries, 'A leaf needs no child selection.');
        self::assertCount(1, array_filter($statements, static fn (array $statement): bool => str_contains($statement['sql'], 'JOIN tree_node leaf')));
        $postPage = $client->request('GET', '/api/pages/en/services/journal/entry')->toArray();
        self::assertSame(['Services', 'Public journal', 'Public entry'], array_column($postPage['breadcrumbs'], 'name'));

        $groupMenu = $client->request('GET', '/api/navigation')->toArray()['items'];
        $groupEntry = array_find($groupMenu, static fn (array $item): bool => true === ($item['group'] ?? false));
        self::assertNotNull($groupEntry);
        self::assertSame('Services', $groupEntry['labels']['fr']);
        $db->update('navigation_entry', ['labels' => '{"en":"Services"}'], ['id' => $group]);
        $unlabelledGroup = $client->request('GET', '/api/pages/de/services/team')->toArray();
        self::assertSame(['', 'Public team'], array_column($unlabelledGroup['breadcrumbs'], 'name'), 'A group without a label still has no page title to fall back to.');

        foreach (['tag/guides', 'category/testing'] as $suffix) {
            self::assertSame(404, $client->request('GET', '/api/pages/en/services/' . $suffix)->getStatusCode());
        }
        $db->executeStatement('UPDATE navigation_entry SET visible = ?', [false], [\Doctrine\DBAL\Types\Types::BOOLEAN]);
        $navigation = $client->request('GET', '/api/navigation')->toArray();
        self::assertTrue($navigation['initialized']);
        self::assertSame([], $navigation['items']);
    }

    public function testTheSiteSettingsNameTheFirstPublishedBlogListingPerLanguage(): void
    {
        $client = $this->editor();
        $paths = static fn (): array => $client->request('GET', '/api/site')->toArray()['blog']['paths'];
        $before = $paths();
        $journal = $this->create($client, 'listing', 'journal');
        $corner = $this->create($client, 'listing', 'corner');
        self::assertSame($before, $paths(), 'A draft has no public address.');

        foreach (['en', 'de', 'fr'] as $locale) {
            $this->state($client, $corner['id'], $locale, 'published');
        }

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $journal['id'], $locale, 'published');
        }
        $db = self::getContainer()->get(Connection::class);
        $db->update('navigation_entry', ['visible' => false], ['id' => $journal['entryId']], ['visible' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertEquals(['en' => '/en/journal', 'de' => '/de/journal', 'fr' => '/fr/corner'], $paths(), 'Menu order decides, also for a listing hidden from the menu.');

        foreach ($paths() as $path) {
            self::assertSame(200, $client->request('GET', '/api/pages' . $path)->getStatusCode(), $path);
        }
        $db->update('page', ['visible_until' => '2000-01-01 00:00:00'], ['id' => $journal['id']]);
        self::assertSame('/en/corner', $paths()['en'], 'A listing outside its window is not public.');
        $db->update('page', ['trashed' => true], ['id' => $corner['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::assertSame([], $paths());
        $db->update('page', ['trashed' => false], ['id' => $corner['id']], ['trashed' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        self::getContainer()->get(ModuleStates::class)->save('blog', false);
        self::assertSame([], $paths(), 'Blog is off.');
    }

    public function testTheSiteSettingsNameNoAddressInALanguageThatIsSwitchedOff(): void
    {
        $client = $this->editor();
        $journal = $this->create($client, 'listing', 'journal');

        foreach (['en', 'de'] as $locale) {
            $this->state($client, $journal['id'], $locale, 'published');
        }

        foreach ([[['en', 'de'], ['en', 'de'], 200], [['en', 'fr'], ['en'], 404], [['en', 'de'], ['en', 'de'], 200]] as [$offered, $named, $status]) {
            $visitor = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
            $visitor->disableReboot();
            self::getContainer()->set(SiteLanguages::class, new SiteLanguages($offered));
            self::assertEqualsCanonicalizing($named, array_keys($visitor->request('GET', '/api/site')->toArray()['blog']['paths']));
            self::assertSame($status, $visitor->request('GET', '/api/pages/de/journal')->getStatusCode());
        }
    }

    public function testFeedSelfAddressMatchesItsListingOrWholeSiteScope(): void
    {
        $client = $this->editor();

        foreach (['journal', 'blog'] as $slug) {
            $listing = $this->create($client, 'listing', $slug);
            $post = $this->create($client, 'post', 'entry', $listing['entryId']);
            $this->state($client, $listing['id'], 'en', 'published');
            $this->state($client, $post['id'], 'en', 'published');
            $byPath = $client->request('GET', '/api/feed?locale=en&listing=' . $slug)->getContent();
            self::assertSame($byPath, $client->request('GET', '/api/feed?locale=en&listing=' . $listing['id'])->getContent());
            $xml = new \DOMDocument();
            self::assertTrue($xml->loadXML($byPath, \LIBXML_NONET));
            $xpath = new \DOMXPath($xml);
            $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
            self::assertSame('http://localhost/en/' . $slug . '/feed.xml', $xpath->evaluate('string(/a:feed/a:id)'));
            self::assertSame('http://localhost/en/' . $slug . '/feed.xml', $xpath->evaluate('string(/a:feed/a:link[@rel="self"]/@href)'));
            self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:entry)'));
            self::assertSame('urn:uuid:' . $post['id'], $xpath->evaluate('string(/a:feed/a:entry/a:id)'));
        }
        $xml = new \DOMDocument();
        self::assertTrue($xml->loadXML($client->request('GET', '/api/feed?locale=en')->getContent(), \LIBXML_NONET));
        $xpath = new \DOMXPath($xml);
        $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
        self::assertSame('http://localhost/api/feed?locale=en', $xpath->evaluate('string(/a:feed/a:id)'));
        self::assertSame('http://localhost/api/feed?locale=en', $xpath->evaluate('string(/a:feed/a:link[@rel="self"]/@href)'));
        self::assertSame(2.0, $xpath->evaluate('count(/a:feed/a:entry)'));
    }

    public function testDraftSaveKeepsPublicTimestampsAndFeedValidatorsAndTermAliasesRedirect(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'entry', $listing['entryId']);
        $this->state($client, $listing['id'], 'en', 'published');
        $this->state($client, $post['id'], 'en', 'published');
        $before = $client->request('GET', '/api/posts?locale=en')->toArray();
        $feed = $client->request('GET', '/api/feed?locale=en&listing=journal')->getContent();
        $xml = new \DOMDocument();
        self::assertTrue($xml->loadXML($feed, \LIBXML_NONET));
        $xpath = new \DOMXPath($xml);
        $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
        self::assertSame('http://localhost/en/journal/feed.xml', $xpath->evaluate('string(/a:feed/a:id)'));
        self::assertSame('http://localhost/en/journal/feed.xml', $xpath->evaluate('string(/a:feed/a:link[@rel="self"]/@href)'));
        self::assertSame('urn:uuid:' . $post['id'], $xpath->evaluate('string(/a:feed/a:entry/a:id)'));
        $clock->advance(3600);
        $change = $this->change($post);
        $change['translations'][0]['title'] = 'PRIVATE-DRAFT-TITLE';
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change])->getStatusCode());
        self::assertSame($before, $client->request('GET', '/api/posts?locale=en')->toArray());
        self::assertSame($feed, $client->request('GET', '/api/feed?locale=en&listing=journal')->getContent());
        $db = self::getContainer()->get(Connection::class);
        $db->insert('blog_term_alias', ['id' => Uuid::v7()->toRfc4122(), 'term_id' => $post['tagIds'][0], 'locale' => 'en', 'path' => 'old-guides', 'source_type' => 'slug']);
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $counter = $kernel->queryCounter();
        $counter->beginCapture();
        $alias = $client->request('GET', '/api/pages/en/journal/tag/old-guides')->toArray();
        $statements = $counter->endCapture();
        self::assertSame('/en/journal/tag/guides', $alias['redirectTo']);
        self::assertNotEmpty($statements);
        self::assertStringNotContainsString('SELECT COUNT(*)', implode("\n", array_column($statements, 'sql')));
        $this->state($client, $post['id'], 'en', 'draft');
        $empty = $client->request('GET', '/api/feed?locale=en&listing=journal');
        $etag = $empty->getHeaders()['etag'][0];
        $clock->advance(3600);
        self::assertSame(304, $client->request('GET', '/api/feed?locale=en&listing=journal', ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
    }

    public function testUnpublishedListingScopeAndReorderedTermSetsDoNotNeedPublishPermission(): void
    {
        $actions = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'structure.read', 'structure.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $listing = $this->create($client, 'listing', 'journal');
        $post = $this->create($client, 'post', 'entry', $listing['entryId']);
        $extra = self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['translations' => [['locale' => 'en', 'name' => 'Second', 'slug' => 'second']]]);
        $saved = $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($post), 'categoryIds' => [$extra, $this->categoryId], 'newTags' => ['Second tag']]]);
        self::assertSame(200, $saved->getStatusCode());
        $post = $saved->toArray();
        $this->state($client, $post['id'], 'en', 'published');
        $actions = array_values(array_diff($actions, ['page.publish']));
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($post), 'categoryIds' => array_reverse($post['categoryIds']), 'tagIds' => array_reverse($post['tagIds'])]])->getStatusCode());
        $changed = $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => [...$this->change($listing), 'members' => [$post['id']], 'includeSubListings' => false]]);
        self::assertSame(200, $changed->getStatusCode());
        self::assertFalse($changed->toArray()['includeSubListings']);
        self::assertSame([$post['id']], $changed->toArray()['members']);
        $actions = array_values(array_diff($actions, ['page.write']));
        $probe = $client->request('GET', '/api/admin/page-edit/page/' . $post['id']);
        self::assertSame(403, $probe->getStatusCode());
        self::assertStringNotContainsString('PRIVATE-POST-BODY', $probe->getContent(false));
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    private function subcategory(string $slug, string $parent): string
    {
        return self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['parentId' => $parent, 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => ucfirst($slug), 'slug' => $slug], ['en', 'de'])]);
    }

    /** @param list<string>|null $ids null for the picker in Structure
     * @return array<string,array<string,string>> */
    private function categoryPaths(?array $ids): array
    {
        return array_column(self::getContainer()->get(\App\Core\Site\Application\NavigationCategoryTargets::class)->entries($ids), 'paths', 'id');
    }

    /** @return array<string,mixed> */
    private function undatedPost(Client $client): array
    {
        $listing = $this->create($client, 'listing', 'journal');
        $this->state($client, $listing['id'], 'en', 'published');
        $body = $this->body('post', 'story', $listing['entryId']);
        unset($body['publishedAt']);
        $post = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->toArray();
        self::assertNull($post['publishedAt']);

        return $post;
    }

    private function editor(?PermissionCatalog $catalog = null, ?Clock $clock = null, Profile $profile = Profile::Editorial): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(Clock::class, $clock ?? new MutableClock());
        self::getContainer()->get(DevelopmentPages::class)->load();
        $this->categoryId = self::getContainer()->get(WriteTaxonomy::class)->save('categories', null, ['translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => 'Testing', 'slug' => 'testing'], ['en', 'de', 'fr'])]);

        if ($catalog instanceof PermissionCatalog) {
            self::getContainer()->set(PermissionCatalog::class, $catalog);
        }
        self::signInAs($client, self::staff(uniqid('n4-', true) . '@example.invalid', profiles: [$profile]));

        return $client;
    }

    /** @return array<string,mixed> */
    private function create(Client $client, string $type, string $slug, ?string $parent = null): array
    {
        $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->body($type, $slug, $parent)]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @return array<string,mixed> */
    private function body(string $type, string $slug, ?string $parent = null): array
    {
        $translations = array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => 'Public ' . $slug, 'slug' => $slug, 'slugAutomatic' => false], ['en', 'de', 'fr']);

        return ['type' => $type, 'entry' => ['root' => 'nav:main', 'parentId' => $parent], 'translations' => $translations, 'contents' => 'listing' === $type ? [] : [['new' => ['name' => 'PRIVATE-POST-BODY', 'type' => 'section', 'blocks' => [['id' => Uuid::v7()->toRfc4122(), 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => array_fill_keys(['en', 'de', 'fr'], ['body' => 'Public text']), 'omittedIn' => []]]]]], ...('post' === $type ? ['publishedAt' => '2026-01-01T00:00:00Z', 'categoryIds' => [$this->categoryId], 'newTags' => ['Guides']] : []), ...('listing' === $type ? ['listingType' => 'blog'] : [])];
    }

    /** @param array<string,mixed> $page
     * @return array<string,mixed> */
    private function change(array $page): array
    {
        $translations = array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            return $row;
        }, $page['translations']);

        return ['version' => $page['version'], 'translations' => $translations, 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents']), 'publishedAt' => $page['publishedAt'], ...('post' === $page['type'] ? ['categoryIds' => $page['categoryIds'], 'tagIds' => $page['tagIds']] : [])];
    }

    private function state(Client $client, string $id, string $locale, string $to, ?string $at = null): void
    {
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=' . $locale)->toArray();
        $languages = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $state = array_find($languages, static fn (array $row): bool => $locale === $row['locale']);
        self::assertNotNull($state);
        $response = $client->request('POST', '/api/admin/pages/' . $id . '/languages/' . $locale . '/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => $to, 'revision' => $state['version'], ...(in_array($to, ['published', 'scheduled'], true) ? ['checkRevision' => $check['checkRevisions'][$locale]] : []), ...(null === $at ? [] : ['publishAt' => $at])]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    private function assertChannels(Client $client, string $id, string $locale, bool $visible): void
    {
        $response = $client->request('GET', '/api/posts?locale=' . $locale);
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-cache', $response->getHeaders()['cache-control'][0]);
        self::assertSame($visible, in_array($id, array_column($response->toArray()['items'], 'id'), true));
        $listing = $client->request('GET', '/api/pages/' . $locale . '/journal')->toArray();
        self::assertSame($visible, in_array($id, array_column($listing['children'], 'id'), true));
        self::assertSame($visible ? 200 : 404, $client->request('GET', '/api/pages/' . $locale . '/journal/testing')->getStatusCode());
        $tags = $client->request('GET', '/api/tags?locale=' . $locale);
        self::assertSame($visible ? 1 : 0, count($tags->toArray()['items']));
        $categories = $client->request('GET', '/api/categories?locale=' . $locale);
        self::assertSame($visible ? 1 : 0, count($categories->toArray()['items']));
        $feed = $client->request('GET', '/api/feed?locale=' . $locale);
        self::assertStringContainsString('application/atom+xml', $feed->getHeaders()['content-type'][0]);
        $xml = new \DOMDocument();
        self::assertTrue($xml->loadXML($feed->getContent(), \LIBXML_NONET));
        $xpath = new \DOMXPath($xml);
        $xpath->registerNamespace('a', 'http://www.w3.org/2005/Atom');
        self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:id[normalize-space()])'));
        self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:title[normalize-space()])'));
        self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:author/a:name[normalize-space()])'));
        self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:updated[normalize-space()])'));
        self::assertSame(1.0, $xpath->evaluate('count(/a:feed/a:link[@rel="self" and starts-with(@href,"http")])'));
        self::assertSame($visible ? 1 : 0, $xml->getElementsByTagName('entry')->length);
        self::assertSame($visible ? 1.0 : 0.0, $xpath->evaluate('count(/a:feed/a:entry[a:id and a:title and a:updated and a:published and a:summary and a:link])'));
        $sitemap = $client->request('GET', '/api/sitemap');
        self::assertSame($visible, in_array('/' . $locale . '/journal/testing', array_column($sitemap->toArray()['items'], 'path'), true));

        foreach ([$tags, $categories, $feed, $sitemap] as $channel) {
            self::assertStringContainsString('no-cache', $channel->getHeaders()['cache-control'][0]);
        }
    }
}
