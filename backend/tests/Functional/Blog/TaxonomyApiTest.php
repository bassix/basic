<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\StaffAccounts;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class TaxonomyApiTest extends ApiTestCase
{
    use ManagedPageFixtures;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\PHPUnit\Framework\Attributes\TestWith(['tags'])]
    #[\PHPUnit\Framework\Attributes\TestWith(['categories'])]
    public function testFlatWindowIsBoundedAndCompleteCatalogueRemainsAvailable(string $kind): void
    {
        $client = $this->editor();

        for ($i = 0; $i < 26; ++$i) {
            $this->term($client, $kind, sprintf('window-%02d', $i));
        }
        $url = '/api/admin/blog/' . $kind;
        $unpaged = $client->request('GET', $url)->toArray()['items'];
        self::assertCount('categories' === $kind ? 27 : 26, $unpaged);
        $page = $client->request('GET', $url . '?q=window-&page=2&size=20&locale=en')->toArray();
        self::assertSame([26, 2, 2, 20, 6], [$page['total'], $page['page'], $page['pages'], $page['pageSize'], count($page['items'])]);

        foreach ([20, 25, 50, 100] as $size) {
            self::assertCount(min($size, 26), $client->request('GET', $url . '?q=window-&size=' . $size)->toArray()['items']);
        }
        self::assertSame([], $client->request('GET', $url . '?q=window-&page=999999&size=20')->toArray()['items']);

        foreach (['size=0', 'size=1', 'size=101', 'size=20.0', 'size[]=20', 'size=20&page=0'] as $invalid) {
            self::assertSame(422, $client->request('GET', $url . '?' . $invalid)->getStatusCode(), $kind . $invalid);
        }
        self::assertCount(count($unpaged), $client->request('GET', $url)->toArray()['items'], 'Tree and picker catalogues are not paged.');
    }

    public function testDefaultHintIsAdminOnlyAndTracksExistenceRatherThanItsName(): void
    {
        $editor = $this->editor();
        $this->term($editor, 'categories', 'other');
        self::assertSame(200, $this->send($editor, 'PUT', 'categories/' . Term::DEFAULT_ID, $this->translation('renamed-default'))->getStatusCode());
        $items = $editor->request('GET', '/api/admin/blog/categories')->toArray()['items'];
        self::assertSame([Term::DEFAULT_ID], array_values(array_column(array_filter($items, static fn (array $item): bool => $item['isDefault']), 'id')));
        $this->send($editor, 'POST', 'posts', [...$this->post(), 'categoryIds' => [Term::DEFAULT_ID]]);
        $public = $this->client()->request('GET', '/api/blog/categories?locale=en')->toArray();
        self::assertNotEmpty($public['items']);
        self::assertStringNotContainsString('isDefault', json_encode($public, \JSON_THROW_ON_ERROR));
        self::assertSame(204, $this->remove($editor, 'categories', Term::DEFAULT_ID, $this->record($editor, 'categories', Term::DEFAULT_ID))->getStatusCode());
        $remaining = $editor->request('GET', '/api/admin/blog/categories')->toArray()['items'];
        self::assertCount(1, $remaining);
        self::assertSame([], array_values(array_filter($remaining, static fn (array $item): bool => $item['isDefault'])));
    }

    public function testOptionalMembershipAndOmittedUpdateAreDistinct(): void
    {
        $editor = $this->editor();
        $post = $this->send($editor, 'POST', 'posts', $this->post())->toArray();
        self::assertSame([], $post['categoryIds']);
        self::assertSame([], $post['tagIds']);
        $tag = $this->term($editor, 'tags', 'topic');
        $body = [...$this->post(), 'version' => 1, 'categoryIds' => [Term::DEFAULT_ID], 'tagIds' => [$tag['id']]];
        self::assertSame(200, $this->send($editor, 'PUT', 'posts/' . $post['id'], $body)->getStatusCode());
        $saved = $this->send($editor, 'PUT', 'posts/' . $post['id'], [...$this->post(), 'version' => 2])->toArray();
        self::assertSame([Term::DEFAULT_ID], $saved['categoryIds']);
        self::assertSame([$tag['id']], $saved['tagIds']);
        $cleared = $this->send($editor, 'PUT', 'posts/' . $post['id'], [...$this->post(), 'version' => 3, 'categoryIds' => [], 'tagIds' => []])->toArray();
        self::assertSame([], $cleared['categoryIds']);
        self::assertSame([], $cleared['tagIds']);
        self::assertSame(0, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_category'));
        self::assertSame(0, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_tag'));
    }

    public function testDefaultDeletionRequiresCurrentConfirmationAndPreservesPublicPost(): void
    {
        $editor = $this->editor();
        $other = $this->term($editor, 'categories', 'other');
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'categoryIds' => [Term::DEFAULT_ID, $other['id']]])->toArray();
        $before = $this->snapshot();
        $refused = $this->send($editor, 'DELETE', 'categories/' . Term::DEFAULT_ID);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame('state_conflict', $refused->toArray(false)['code']);
        self::assertSame($before, $this->snapshot());
        $old = $this->record($editor, 'categories', Term::DEFAULT_ID);
        $updated = $this->send($editor, 'PUT', 'posts/' . $post['id'], [...$this->post(), 'version' => 1])->toArray();
        self::assertSame(2, $updated['version']);
        $before = $this->snapshot();
        self::assertSame(409, $this->remove($editor, 'categories', Term::DEFAULT_ID, $old)->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $current = $this->record($editor, 'categories', Term::DEFAULT_ID);
        self::assertSame(204, $this->remove($editor, 'categories', Term::DEFAULT_ID, $current)->getStatusCode());
        $saved = $this->record($editor, 'posts', $post['id']);
        self::assertSame([$other['id']], $saved['categoryIds']);
        self::assertSame(3, $saved['version']);
        self::assertSame($post['translations'], $saved['translations']);
        self::assertSame($post['status'], $saved['status']);
        self::assertSame($post['publishedAt'], $saved['publishedAt']);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::assertSame(404, $editor->request('GET', '/api/admin/blog/categories/' . Term::DEFAULT_ID)->getStatusCode());
        self::assertSame(200, $this->client()->request('GET', '/api/blog/posts/en/taxonomy-post')->getStatusCode());
        self::assertSame(204, $this->remove($editor, 'categories', $other['id'], $this->record($editor, 'categories', $other['id']))->getStatusCode());
        self::assertSame([], $this->record($editor, 'posts', $post['id'])['categoryIds']);
        self::assertSame(200, $this->client()->request('GET', '/api/blog/posts/en/taxonomy-post')->getStatusCode());
    }

    public function testConfirmedDefaultReassignmentDeduplicatesAndPreventsReseeding(): void
    {
        $editor = $this->editor();
        $target = $this->term($editor, 'categories', 'target');
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'categoryIds' => [Term::DEFAULT_ID, $target['id']]])->toArray();
        self::assertSame(204, $this->remove($editor, 'categories', Term::DEFAULT_ID, $this->record($editor, 'categories', Term::DEFAULT_ID), ['reassignTo' => $target['id']])->getStatusCode());
        $saved = $this->record($editor, 'posts', $post['id']);
        self::assertSame([$target['id']], $saved['categoryIds']);
        self::assertSame(2, $saved['version']);
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_category'));
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_term'));
    }

    public function testTreeMoveReorderWarningsAndAliasesUseStableIdentities(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', ['parentId' => $parent['id']]);
        $sibling = $this->term($editor, 'categories', 'sibling', ['parentId' => $parent['id']]);
        self::assertSame(1, $child['depth']);
        self::assertSame('parent/child', $child['paths']['en']);
        $before = $this->snapshot();
        $cycle = $this->send($editor, 'PUT', 'categories/' . $parent['id'], [...$this->translation('parent'), 'parentId' => $child['id']]);
        self::assertSame(422, $cycle->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $reorder = $this->send($editor, 'POST', 'categories/reorder', ['parentId' => $parent['id'], 'ids' => [$sibling['id'], $child['id']]]);
        self::assertSame(200, $reorder->getStatusCode(), $reorder->getContent(false));
        self::assertSame(0, $this->record($editor, 'categories', $sibling['id'])['sortOrder']);
        $moved = $this->send($editor, 'PUT', 'categories/' . $child['id'], [...$this->translation('child'), 'parentId' => null])->toArray();
        self::assertSame($child['id'], $moved['id']);
        self::assertSame(0, $moved['depth']);
        self::assertSame('child', $moved['paths']['en']);
        self::assertSame($child['id'], self::getContainer()->get(TaxonomyRepository::class)->alias('en', 'parent/child', 'path'));
        $fr = ['locale' => 'fr', 'name' => 'Enfant', 'slug' => 'enfant'];
        $warned = $this->send($editor, 'PUT', 'categories/' . $child['id'], ['parentId' => $parent['id'], 'translations' => [$fr]])->toArray();
        self::assertNull($warned['paths']['fr']);
        self::assertSame([$parent['id']], $warned['missingAncestors']['fr']);
        self::assertSame(200, $this->send($editor, 'PUT', 'categories/' . $parent['id'], ['translations' => [...$this->translation('parent')['translations'], ['locale' => 'fr', 'name' => 'Rubrique', 'slug' => 'rubrique']]])->getStatusCode());
        self::assertSame('rubrique/enfant', $this->record($editor, 'categories', $child['id'])['paths']['fr']);
    }

    public function testParentDeletionProposesCollisionBeforeMovingChildrenAndPosts(): void
    {
        $editor = $this->editor();
        $root = $this->term($editor, 'categories', 'same');
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'same', ['parentId' => $parent['id']]);
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'categoryIds' => [$parent['id']]])->toArray();
        $current = $this->record($editor, 'categories', $parent['id']);
        self::assertSame(1, $current['childCount']);
        self::assertSame(1, $current['postCount']);
        $before = $this->snapshot();
        $collision = $this->remove($editor, 'categories', $parent['id'], $current, ['reassignTo' => $root['id']]);
        self::assertSame(409, $collision->getStatusCode());
        self::assertSame('same-2', $collision->toArray(false)['slugChanges'][0]['newSlug']);
        self::assertSame($before, $this->snapshot());
        self::assertSame(204, $this->remove($editor, 'categories', $parent['id'], $current, ['reassignTo' => $root['id'], 'confirmSlugChanges' => 'true'])->getStatusCode());
        self::assertSame('same-2', $this->record($editor, 'categories', $child['id'])['paths']['en']);
        self::assertNull($this->record($editor, 'categories', $child['id'])['parentId']);
        self::assertSame([$root['id']], $this->record($editor, 'posts', $post['id'])['categoryIds']);
        self::assertSame($child['id'], self::getContainer()->get(TaxonomyRepository::class)->alias('en', 'parent/same', 'path'));
    }

    public function testParentDeletionReassignsChildrenAndRejectsDescendantDestinationAtomically(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent');
        $child = $this->term($editor, 'categories', 'child', ['parentId' => $parent['id']]);
        $destination = $this->term($editor, 'categories', 'destination');
        $current = $this->record($editor, 'categories', $parent['id']);
        $before = $this->snapshot();
        self::assertSame(422, $this->remove($editor, 'categories', $parent['id'], $current, ['childPolicy' => 'reassign', 'childParentId' => $child['id']])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertSame(204, $this->remove($editor, 'categories', $parent['id'], $current, ['childPolicy' => 'reassign', 'childParentId' => $destination['id']])->getStatusCode());
        self::assertSame('destination/child', $this->record($editor, 'categories', $child['id'])['paths']['en']);
    }

    public function testTagMergeKeepsTargetTranslationsAndDeduplicatesMembership(): void
    {
        $editor = $this->editor();
        $source = $this->term($editor, 'tags', 'source', ['translations' => [...$this->translation('source')['translations'], ['locale' => 'fr', 'name' => 'Source FR', 'slug' => 'source-fr']]]);
        $target = $this->term($editor, 'tags', 'target');
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$source['id'], $target['id']]])->toArray();
        $current = $this->record($editor, 'tags', $source['id']);
        $before = $this->snapshot();
        self::assertSame(409, $this->send($editor, 'POST', 'tags/' . $source['id'] . '/merge', ['targetId' => $target['id']])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $merged = $this->send($editor, 'POST', 'tags/' . $source['id'] . '/merge', ['targetId' => $target['id'], 'confirm' => true, 'usageRevision' => $current['usageRevision']]);
        self::assertSame(200, $merged->getStatusCode(), $merged->getContent(false));
        self::assertSame($target['id'], $merged->toArray()['id']);
        self::assertSame(['target', 'source-fr'], array_column($merged->toArray()['translations'], 'slug'));
        self::assertSame(['Target', 'Source FR'], array_column($merged->toArray()['translations'], 'name'));
        self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/fr/source-fr')->getStatusCode(), 'A translation without a published post has no public tag.');
        $live = $this->client()->request('GET', '/api/blog/tags/en/target')->toArray();
        self::assertSame($target['id'], $live['id']);
        self::assertSame('/en/blog/tag/target', $this->client()->request('GET', '/api/blog/tags/en/source')->toArray()['redirectPath']);
        self::assertNull($live['redirectPath']);
        self::assertSame(404, $editor->request('GET', '/api/admin/blog/tags/' . $source['id'])->getStatusCode());
        self::assertSame([$target['id']], $this->record($editor, 'posts', $post['id'])['tagIds']);
        self::assertSame(2, $this->record($editor, 'posts', $post['id'])['version']);
        self::assertSame(1, self::db()->fetchOne('SELECT COUNT(*) FROM blog_post_tag'));
        self::assertSame([], $editor->request('GET', '/api/admin/blog/tags?trash=1')->toArray()['items']);
    }

    public function testMergedTagPathsResolveInEveryLanguageLiveSlugsWinAndDeletionStays404(): void
    {
        $editor = $this->editor();
        $locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
        $translations = static fn (string $slug): array => ['translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => $slug . ' ' . $locale, 'slug' => $slug . '-' . $locale], $locales)];
        $source = $this->term($editor, 'tags', 'old', $translations('old'));
        $target = $this->term($editor, 'tags', 'current', $translations('current'));
        self::assertSame(200, $this->send($editor, 'PUT', 'tags/' . $source['id'], $translations('renamed'))->getStatusCode());
        $source = $this->record($editor, 'tags', $source['id']);
        $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$target['id']], 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => 'Public post', 'slug' => 'public-post', 'excerpt' => '', 'bodyMarkdown' => 'Synthetic body'], $locales)]);
        self::assertSame(200, $this->send($editor, 'POST', 'tags/' . $source['id'] . '/merge', ['targetId' => $target['id'], 'confirm' => true, 'usageRevision' => $source['usageRevision']])->getStatusCode());

        foreach ($locales as $locale) {
            $resolved = $this->client()->request('GET', '/api/blog/tags/' . $locale . '/old-' . $locale)->toArray();
            self::assertSame($target['id'], $resolved['id']);
            self::assertSame('current-' . $locale, $resolved['slug']);
            self::assertSame('/' . $locale . '/blog/tag/current-' . $locale, $resolved['redirectPath']);
            self::assertSame($resolved['redirectPath'], $resolved['href']);
            self::assertSame('tag', $resolved['kind']);
            self::assertSame($locale, $resolved['locale']);
            self::assertSame('current-' . $locale, $resolved['path']);
            self::assertSame([['id' => $target['id'], 'name' => 'current ' . $locale, 'href' => $resolved['href']]], $resolved['breadcrumbs']);
            self::assertSame($locales, array_column($resolved['alternates'], 'locale'));
            self::assertArrayNotHasKey('postCount', $resolved);
            self::assertSame($resolved['href'], $this->client()->request('GET', '/api/blog/tags/' . $locale . '/renamed-' . $locale)->toArray()['redirectPath']);
        }
        $replacement = $this->term($editor, 'tags', 'old', ['translations' => [['locale' => 'en', 'name' => 'Replacement', 'slug' => 'old-en']]]);
        $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$replacement['id']]]);
        $live = $this->client()->request('GET', '/api/blog/tags/en/old-en')->toArray();
        self::assertSame($replacement['id'], $live['id']);
        self::assertNull($live['redirectPath']);
        self::assertSame(204, $this->remove($editor, 'tags', $replacement['id'], $this->record($editor, 'tags', $replacement['id']))->getStatusCode());
        self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/en/old-en')->getStatusCode(), 'Deleting a reused live slug must not revive its previous alias.');
        $latest = $this->term($editor, 'tags', 'latest', $translations('latest'));
        $current = $this->record($editor, 'tags', $target['id']);
        self::assertSame(200, $this->send($editor, 'POST', 'tags/' . $target['id'] . '/merge', ['targetId' => $latest['id'], 'confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());
        self::assertSame('latest-de', $this->client()->request('GET', '/api/blog/tags/de/old-de')->toArray()['slug']);
        self::assertSame(204, $this->remove($editor, 'tags', $latest['id'], $this->record($editor, 'tags', $latest['id']))->getStatusCode());

        foreach ($locales as $locale) {
            self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/' . $locale . '/old-' . $locale)->getStatusCode());
            self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/' . $locale . '/current-' . $locale)->getStatusCode());
        }
    }

    public function testRenamedTagHistoryIsPerLanguageAndFollowsTrashRestoreAndCurrentAddressPrecedence(): void
    {
        $editor = $this->editor();
        $locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
        $translations = static fn (string $slug): array => ['translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'name' => $slug . ' ' . $locale, 'slug' => $slug . '-' . $locale], $locales)];
        $tag = $this->term($editor, 'tags', 'former', $translations('former'));
        $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$tag['id']], 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => 'Public post', 'slug' => 'public-post', 'excerpt' => '', 'bodyMarkdown' => 'Synthetic body'], $locales)]);

        foreach (['middle', 'current'] as $slug) {
            self::assertSame(200, $this->send($editor, 'PUT', 'tags/' . $tag['id'], $translations($slug))->getStatusCode());
        }

        foreach ([false, true, false] as $trashed) {
            $current = $this->record($editor, 'tags', $tag['id']);

            if ($current['trashed'] !== $trashed) {
                self::assertSame(200, $this->send($editor, 'POST', 'tags/' . $tag['id'] . ($trashed ? '/trash' : '/restore'), ['confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());
            }

            foreach ($locales as $locale) {
                foreach (['former', 'middle', 'current'] as $slug) {
                    $response = $this->client()->request('GET', '/api/blog/tags/' . $locale . '/' . $slug . '-' . $locale);
                    self::assertSame($trashed ? 404 : 200, $response->getStatusCode());

                    if (!$trashed) {
                        $resolved = $response->toArray();
                        self::assertSame($tag['id'], $resolved['id']);
                        self::assertSame('/' . $locale . '/blog/tag/current-' . $locale, $resolved['href']);
                        self::assertSame('current' === $slug ? null : $resolved['href'], $resolved['redirectPath']);
                    }
                }
            }
        }
        self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/de/former-fr')->getStatusCode());
        self::assertSame(200, $this->send($editor, 'PUT', 'tags/' . $tag['id'], $translations('middle'))->getStatusCode());

        foreach ($locales as $locale) {
            $restoredAddress = $this->client()->request('GET', '/api/blog/tags/' . $locale . '/middle-' . $locale);
            self::assertSame(200, $restoredAddress->getStatusCode());
            self::assertNull($restoredAddress->toArray()['redirectPath']);
            self::assertSame('/' . $locale . '/blog/tag/middle-' . $locale, $this->client()->request('GET', '/api/blog/tags/' . $locale . '/current-' . $locale)->toArray()['redirectPath']);
        }
        $replacement = $this->term($editor, 'tags', 'replacement', ['translations' => [['locale' => 'en', 'name' => 'Replacement', 'slug' => 'former-en']]]);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/en/former-en')->getStatusCode(), 'An empty current tag must also win over a historical address.');
        $post = $this->post();
        $post['translations'][0]['slug'] = 'replacement-post';
        $this->send($editor, 'POST', 'posts', [...$post, 'tagIds' => [$replacement['id']]]);
        $live = $this->client()->request('GET', '/api/blog/tags/en/former-en')->toArray();
        self::assertSame($replacement['id'], $live['id']);
        self::assertNull($live['redirectPath']);
        self::assertSame(204, $this->remove($editor, 'tags', $replacement['id'], $this->record($editor, 'tags', $replacement['id']))->getStatusCode());
        self::assertSame(404, $this->client()->request('GET', '/api/blog/tags/en/former-en')->getStatusCode());
    }

    public function testContentTagFilterCombinesFiltersBeforePaginationAndRequiresContentPermission(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$tag['id']]])->toArray();
        $draft = $this->post();
        $draft['translations'][0]['slug'] = 'tagged-draft';
        $draft = $this->send($editor, 'POST', 'posts', [...$draft, 'status' => 'draft', 'tagIds' => [$tag['id']]])->toArray();
        $url = '/api/admin/content?tag=' . $tag['id'];
        $response = $editor->request('GET', $url . '&pageSize=1&sort=status&direction=asc');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(2, $response->toArray()['total']);
        self::assertSame(2, $response->toArray()['pages']);
        self::assertSame([$draft['id']], array_column($response->toArray()['items'], 'id'));
        self::assertSame([$post['id']], array_column($editor->request('GET', $url . '&status=published&language=en&search=Taxonomy')->toArray()['items'], 'id'));
        self::assertSame([], $editor->request('GET', $url . '&kind=page')->toArray()['items']);
        self::assertSame([], $editor->request('GET', '/api/admin/content?tag=019abaaa-0000-7000-8000-000000000099')->toArray()['items']);

        foreach (['tag=not-a-uuid', 'tag=', 'tag%5B%5D=value'] as $invalid) {
            self::assertContains($editor->request('GET', '/api/admin/content?' . $invalid)->getStatusCode(), [400, 422]);
        }
        $contact = $this->editor(Profile::Contact);

        foreach ([[$this->client(), 401], [$contact, 403]] as [$client, $status]) {
            $refused = $client->request('GET', $url);
            self::assertSame($status, $refused->getStatusCode());
            self::assertArrayNotHasKey('items', $refused->toArray(false));
            self::assertStringNotContainsString($post['id'], $refused->getContent(false));
        }
    }

    public function testTagRenameCollisionAndConfirmedDeletionKeepThePost(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $this->term($editor, 'tags', 'occupied');
        $before = $this->snapshot();
        $rename = ['translations' => [['locale' => 'en', 'name' => 'Different name', 'slug' => 'occupied']]];
        $collision = $this->send($editor, 'PUT', 'tags/' . $tag['id'], $rename);
        self::assertSame(409, $collision->getStatusCode());
        self::assertSame('name_conflict', $collision->toArray(false)['code']);
        self::assertSame('occupied-2', $collision->toArray(false)['slugChanges'][0]['newSlug']);
        self::assertSame($before, $this->snapshot());
        $renamed = $this->send($editor, 'PUT', 'tags/' . $tag['id'], [...$rename, 'confirmSlugChanges' => true])->toArray();
        self::assertSame('occupied-2', $renamed['translations'][0]['slug']);
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$tag['id']]])->toArray();
        $before = $this->snapshot();
        self::assertSame(409, $this->send($editor, 'DELETE', 'tags/' . $tag['id'])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertSame(204, $this->remove($editor, 'tags', $tag['id'], $this->record($editor, 'tags', $tag['id']))->getStatusCode());
        $saved = $this->record($editor, 'posts', $post['id']);
        self::assertSame([], $saved['tagIds']);
        self::assertSame($post['translations'], $saved['translations']);
        self::assertSame(200, $this->client()->request('GET', '/api/blog/posts/en/taxonomy-post')->getStatusCode());
    }

    public function testTagNamesAreUniqueWithinTheirLanguageOnCreateAndRename(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic', ['translations' => [['locale' => 'de', 'name' => '  Neues   Thema ', 'slug' => 'thema']]]);
        $other = $this->term($editor, 'tags', 'other');
        $duplicate = ['translations' => [['locale' => 'en', 'name' => 'New name', 'slug' => 'new-name'], ['locale' => 'de', 'name' => 'neues thema', 'slug' => 'different']], 'confirmSlugChanges' => true];
        $before = $this->snapshot();

        foreach (['POST' => 'tags', 'PUT' => 'tags/' . $other['id']] as $method => $path) {
            $response = $this->send($editor, $method, $path, $duplicate);
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
            self::assertSame(['type' => 'about:blank', 'title' => 'Conflict', 'status' => 409, 'detail' => 'The resource is not in a state that allows this request.', 'code' => 'name_taken', 'locale' => 'de'], $response->toArray(false));
            self::assertSame($before, $this->snapshot());
        }
        // The tag itself is excluded, and another language is a separate namespace.
        self::assertSame(200, $this->send($editor, 'PUT', 'tags/' . $tag['id'], ['translations' => [['locale' => 'de', 'name' => 'Neues Thema', 'slug' => 'thema']]])->getStatusCode());
        self::assertSame(201, $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => 'neues thema', 'slug' => 'new-topic']]])->getStatusCode());
    }

    public function testEmptyTagSlugsAreDerivedAndCollisionsStillNeedConfirmation(): void
    {
        $editor = $this->editor();
        $body = ['translations' => [['locale' => 'en', 'name' => 'C++', 'slug' => ''], ['locale' => 'de', 'name' => 'Grüße', 'slug' => '']]];
        $response = $this->send($editor, 'POST', 'tags', $body);
        self::assertSame(201, $response->getStatusCode());
        $tag = $response->toArray();
        self::assertSame(['de' => 'gruesse', 'en' => 'c'], array_column($tag['translations'], 'slug', 'locale'));
        $collision = ['translations' => [['locale' => 'en', 'name' => 'C#', 'slug' => '']]];
        $before = $this->snapshot();
        $response = $this->send($editor, 'POST', 'tags', $collision);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('name_conflict', $response->toArray(false)['code']);
        self::assertSame('c-2', $response->toArray(false)['slugChanges'][0]['newSlug']);
        self::assertSame($before, $this->snapshot());
        $created = $this->send($editor, 'POST', 'tags', [...$collision, 'confirmSlugChanges' => true])->toArray();
        self::assertSame('c-2', $created['translations'][0]['slug']);
        $body['translations'][0]['name'] = 'Renamed';
        self::assertSame('renamed', array_column($this->send($editor, 'PUT', 'tags/' . $tag['id'], $body)->toArray()['translations'], 'slug', 'locale')['en']);
        self::assertSame(422, $this->send($editor, 'POST', 'categories', $body)->getStatusCode());
        self::assertSame(422, $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => str_repeat('x', 101), 'slug' => '']]])->getStatusCode());
    }

    public function testTagNameAndDerivedSlugRulesRequireWritePermission(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $contact = $this->editor(Profile::Contact);
        $before = $this->snapshot();

        foreach (['POST' => 'tags', 'PUT' => 'tags/' . $tag['id']] as $method => $path) {
            foreach (['Topic', 'New tag'] as $name) {
                $response = $this->send($contact, $method, $path, ['translations' => [['locale' => 'en', 'name' => $name, 'slug' => '']]]);
                self::assertSame(403, $response->getStatusCode());
                self::assertArrayNotHasKey('locale', $response->toArray(false));
                self::assertSame($before, $this->snapshot());
            }
        }
    }

    public function testTagRoutesUseTheCentralGateAndRefusedWritesChangeNothing(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'topic');
        $contact = $this->editor(Profile::Contact);
        $before = $this->snapshot();

        foreach ([[$this->client(), 401], [$contact, 403]] as [$client, $status]) {
            self::assertSame($status, $this->send($client, 'POST', 'tags/' . $tag['id'] . '/merge', ['targetId' => $tag['id'], 'confirm' => true, 'usageRevision' => $tag['usageRevision']])->getStatusCode());
            self::assertSame($before, $this->snapshot());

            foreach (['tags/' . $tag['id'], 'categories/' . Term::DEFAULT_ID] as $termPath) {
                foreach (['trash', 'restore'] as $action) {
                    self::assertSame($status, $this->send($client, 'POST', $termPath . '/' . $action, ['confirm' => true, 'usageRevision' => $tag['usageRevision']])->getStatusCode());
                    self::assertSame($before, $this->snapshot());
                }
            }

            foreach (['GET', 'POST', 'PUT', 'DELETE'] as $method) {
                $path = 'tags' . ('POST' === $method ? '' : '/' . $tag['id']);
                $response = 'GET' === $method ? $client->request('GET', '/api/admin/blog/' . $path) : $this->send($client, $method, $path, $this->translation('changed'));
                self::assertSame($status, $response->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }
        }

        foreach ([['categoryIds' => [$tag['id']]], ['tagIds' => [Term::DEFAULT_ID]]] as $invalid) {
            self::assertSame(422, $this->send($editor, 'POST', 'posts', [...$this->post(), ...$invalid])->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }
        $origin = $editor->request('POST', '/api/admin/blog/tags', ['headers' => ['Origin' => 'https://foreign.example', 'Content-Type' => 'application/json'], 'body' => json_encode($this->translation('foreign'), \JSON_THROW_ON_ERROR)]);
        self::assertSame(403, $origin->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    public function testSelectedNonAdjacentTermsUseRowPermissionsAndLeaveTheSentinelUntouched(): void
    {
        foreach (['tags', 'categories'] as $kind) {
            $editor = $this->editor();
            $first = $this->term($editor, $kind, 'bulk-first');
            $sentinel = $this->term($editor, $kind, 'bulk-sentinel');
            $last = $this->term($editor, $kind, 'bulk-last');
            $contact = $this->editor(Profile::Contact);
            $before = $this->snapshot();

            foreach ([$first, $last] as $selected) {
                self::assertSame(403, $this->remove($contact, $kind, $selected['id'], $selected)->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }
            $editor = $this->editor();

            foreach ([$first, $last] as $selected) {
                self::assertSame(204, $this->remove($editor, $kind, $selected['id'], $selected)->getStatusCode());
                self::assertSame(404, $editor->request('GET', '/api/admin/blog/' . $kind . '/' . $selected['id'])->getStatusCode());
            }
            self::assertSame($sentinel['usageRevision'], $this->record($editor, $kind, $sentinel['id'])['usageRevision']);
        }
    }

    public function testTrashRestoresAssignmentsAndHidesEveryTermReadWithoutPublishingContent(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'trash-tag');
        $category = $this->term($editor, 'categories', 'trash-category');
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'categoryIds' => [$category['id']], 'tagIds' => [$tag['id']]])->toArray();

        foreach (['tags' => $tag, 'categories' => $category] as $kind => $term) {
            self::assertSame(409, $this->send($editor, 'DELETE', $kind . '/' . $term['id'] . '?confirm=true&usageRevision=' . $term['usageRevision'])->getStatusCode());
            $current = $this->record($editor, $kind, $term['id']);
            $moved = $this->send($editor, 'POST', $kind . '/' . $term['id'] . '/trash', ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
            self::assertSame(200, $moved->getStatusCode(), $moved->getContent(false));
            self::assertTrue($moved->toArray()['trashed']);
            $page = $editor->request('GET', '/api/admin/blog/' . $kind . '?trash=1&page=1&size=20')->toArray();
            self::assertSame([$term['id']], array_column($page['items'], 'id'));
            self::assertSame(1, $page['total']);
            self::assertSame(1, $page['items'][0]['postCount'], 'Trash windows retain the real assignment count.');
            self::assertNotContains($term['id'], array_column($editor->request('GET', '/api/admin/blog/' . $kind . '?page=1&size=20')->toArray()['items'], 'id'));
            self::assertNotContains($term['id'], array_column($editor->request('GET', '/api/admin/blog/' . $kind)->toArray()['items'], 'id'));
            self::assertContains($term['id'], array_column($editor->request('GET', '/api/admin/blog/' . $kind . '?trash=1')->toArray()['items'], 'id'));
            self::assertStringNotContainsString($term['id'], $this->client()->request('GET', '/api/blog/posts/en/taxonomy-post')->getContent());
            self::assertSame(404, $this->client()->request('GET', '/api/blog/' . $kind . '/en/trash-' . ('tags' === $kind ? 'tag' : 'category'))->getStatusCode());
            self::assertSame(422, $this->send($editor, 'POST', $kind, $this->translation('trash-' . ('tags' === $kind ? 'tag' : 'category')))->getStatusCode());
            self::assertSame(409, $this->send($editor, 'PUT', $kind . '/' . $term['id'], $this->translation('changed-hidden'))->getStatusCode());
            $restored = $this->send($editor, 'POST', $kind . '/' . $term['id'] . '/restore', ['confirm' => true, 'usageRevision' => $moved->toArray()['usageRevision']]);
            self::assertSame(200, $restored->getStatusCode(), $restored->getContent(false));
            self::assertFalse($restored->toArray()['trashed']);
        }
        $after = $this->record($editor, 'posts', $post['id']);

        foreach (['categoryIds', 'tagIds', 'version', 'status', 'publishedAt', 'translations'] as $field) {
            self::assertSame($post[$field], $after[$field], $field);
        }
    }

    public function testHiddenAssignmentsSurviveAnEditorSaveButAreNotNewlyAssignedOrCopied(): void
    {
        $editor = $this->editor();
        $tag = $this->term($editor, 'tags', 'retained-hidden-tag');
        $category = $this->term($editor, 'categories', 'retained-hidden-category');
        $body = [...$this->post(), 'status' => 'draft', 'publishedAt' => null, 'tagIds' => [$tag['id']], 'categoryIds' => [$category['id']]];
        $post = $this->send($editor, 'POST', 'posts', $body)->toArray();

        foreach (['tags' => $tag, 'categories' => $category] as $kind => $term) {
            $current = $this->record($editor, $kind, $term['id']);
            self::assertSame(200, $this->send($editor, 'POST', $kind . '/' . $term['id'] . '/trash', ['confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());
        }
        $saved = $this->send($editor, 'PUT', 'posts/' . $post['id'], [...array_diff_key($body, array_flip(['tagIds', 'categoryIds'])), 'version' => 1])->toArray();
        self::assertSame([$tag['id']], $saved['tagIds']);
        self::assertSame([$category['id']], $saved['categoryIds']);
        self::assertSame('draft', $saved['status']);
        self::assertSame(422, $this->send($editor, 'POST', 'posts', $body)->getStatusCode());
        self::assertSame(422, $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['Retained hidden tag']])->getStatusCode());
        $copy = self::getContainer()->get(\App\Core\Site\Application\PageContent::class)->copy($post['id']);
        $copied = $this->record($editor, 'posts', $copy);
        self::assertSame([], $copied['tagIds']);
        self::assertSame([], $copied['categoryIds']);

        $detached = $this->send($editor, 'PUT', 'posts/' . $post['id'], [...$body, 'version' => 2, 'tagIds' => [], 'categoryIds' => []])->toArray();
        self::assertSame([], $detached['tagIds']);
        self::assertSame([], $detached['categoryIds']);

        foreach (['tags' => $tag, 'categories' => $category] as $kind => $term) {
            $current = $this->record($editor, $kind, $term['id']);
            self::assertSame(200, $this->send($editor, 'POST', $kind . '/' . $term['id'] . '/restore', ['confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());
        }
        $restored = $this->record($editor, 'posts', $post['id']);
        self::assertSame(['draft', null, 3], [$restored['status'], $restored['publishedAt'], $restored['version']]);
        self::assertSame([], $restored['tagIds']);
        self::assertSame([], $restored['categoryIds']);
        self::assertSame(404, $this->client()->request('GET', '/api/blog/posts/en/taxonomy-post')->getStatusCode());
    }

    public function testMergeRefusesTrashedEndpointsWithoutChangingAssignmentsOrAliases(): void
    {
        $editor = $this->editor();
        $source = $this->term($editor, 'tags', 'merge-live-source');
        $target = $this->term($editor, 'tags', 'merge-live-target');
        $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$source['id'], $target['id']]]);

        foreach ([$source['id'], $target['id']] as $hiddenId) {
            $hidden = $this->record($editor, 'tags', $hiddenId);
            self::assertSame(200, $this->send($editor, 'POST', 'tags/' . $hiddenId . '/trash', ['confirm' => true, 'usageRevision' => $hidden['usageRevision']])->getStatusCode());
            $current = $this->record($editor, 'tags', $source['id']);
            $before = $this->snapshot();
            $refused = $this->send($editor, 'POST', 'tags/' . $source['id'] . '/merge', ['targetId' => $target['id'], 'confirm' => true, 'usageRevision' => $current['usageRevision']]);
            self::assertSame(409, $refused->getStatusCode());
            self::assertSame('trash', $refused->toArray(false)['violations'][0]['code']);
            self::assertSame($before, $this->snapshot());
            $hidden = $this->record($editor, 'tags', $hiddenId);
            self::assertSame(200, $this->send($editor, 'POST', 'tags/' . $hiddenId . '/restore', ['confirm' => true, 'usageRevision' => $hidden['usageRevision']])->getStatusCode());
        }
    }

    public function testCategoryFormerAddressesAndTagAliasesFollowTrashAndRestoreAndReservedRenamesAreRefused(): void
    {
        $editor = $this->editor();

        foreach (['tags', 'categories'] as $kind) {
            $oldSlug = 'former-' . $kind;
            $slug = 'current-' . $kind;
            $term = $this->term($editor, $kind, 'tags' === $kind ? $slug : $oldSlug);
            $source = 'tags' === $kind ? $this->term($editor, $kind, $oldSlug) : null;
            $body = $this->post();
            $body['translations'][0]['slug'] = 'public-' . $kind;
            $body['tags' === $kind ? 'tagIds' : 'categoryIds'] = [$term['id']];
            $this->send($editor, 'POST', 'posts', $body);
            $changed = null === $source
                ? $this->send($editor, 'PUT', $kind . '/' . $term['id'], [...$this->translation($slug), 'confirmSlugChanges' => true])
                : $this->send($editor, 'POST', 'tags/' . $source['id'] . '/merge', ['targetId' => $term['id'], 'confirm' => true, 'usageRevision' => $source['usageRevision']]);
            self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));
            $other = $this->term($editor, $kind, 'available-' . $kind);
            $path = '/en/blog/' . ('tags' === $kind ? 'tag/' : 'category/') . $slug;

            foreach ([true, false] as $trash) {
                $current = $this->record($editor, $kind, $term['id']);
                self::assertSame(200, $this->send($editor, 'POST', $kind . '/' . $term['id'] . ($trash ? '/trash' : '/restore'), ['confirm' => true, 'usageRevision' => $current['usageRevision']])->getStatusCode());

                foreach ([$oldSlug, $slug] as $address) {
                    $response = $this->client()->request('GET', '/api/blog/' . $kind . '/en/' . $address);
                    self::assertSame($trash ? 404 : 200, $response->getStatusCode(), $kind . '/' . $address . ' trash=' . (int) $trash . ' ' . $response->getContent(false));

                    if (!$trash) {
                        self::assertSame($term['id'], $response->toArray()['id']);
                        self::assertSame($address === $oldSlug ? $path : null, $response->toArray()['redirectPath']);
                    }
                }

                if ('categories' === $kind) {
                    $paths = array_column(self::getContainer()->get(\App\Core\Blog\Application\ReadTaxonomy::class)->sitemap(), 'path');
                    self::assertSame(!$trash, in_array($path, $paths, true));

                    try {
                        $feed = self::getContainer()->get(\App\Core\Blog\Application\ReadBlog::class)->feed('en', $slug);
                        self::assertFalse($trash);
                        self::assertSame($term['id'], $feed['category']['id'] ?? null);
                        self::assertCount(1, $feed['items']);
                    } catch (\Symfony\Component\HttpKernel\Exception\NotFoundHttpException) {
                        self::assertTrue($trash);
                    }
                    // Public discovery is Pages-owned: a legacy category is never implicitly a Page.
                    $publicPaths = array_column($this->client()->request('GET', '/api/blog/sitemap')->toArray()['items'], 'path');
                    self::assertNotContains($path, $publicPaths);
                    self::assertSame(404, $this->client()->request('GET', '/api/blog/feed/en?category=' . $slug)->getStatusCode());
                }

                if ($trash) {
                    foreach ([[$changed->toArray()['translations'][0]['name'], 'unclaimed-' . $kind], ['Different name', $slug]] as [$name, $reserved]) {
                        $before = $this->snapshot();
                        self::assertSame(422, $this->send($editor, 'PUT', $kind . '/' . $other['id'], ['translations' => [['locale' => 'en', 'name' => $name, 'slug' => $reserved]]])->getStatusCode());
                        self::assertSame($before, $this->snapshot());
                    }
                }
            }
        }
    }

    public function testSingleDefaultTrashIsReversibleAndNewContentCanBeSavedWithoutIt(): void
    {
        $editor = $this->editor();
        $current = $this->record($editor, 'categories', Term::DEFAULT_ID);
        $moved = $this->send($editor, 'POST', 'categories/' . Term::DEFAULT_ID . '/trash', ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
        self::assertSame(200, $moved->getStatusCode());
        self::assertTrue($moved->toArray()['trashed']);
        $post = $this->send($editor, 'POST', 'posts', $this->post())->toArray();
        self::assertSame([], $post['categoryIds']);
        $current = $this->record($editor, 'categories', Term::DEFAULT_ID);
        $restored = $this->send($editor, 'POST', 'categories/' . Term::DEFAULT_ID . '/restore', ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
        self::assertSame(200, $restored->getStatusCode());
        self::assertFalse($restored->toArray()['trashed']);
        self::assertSame([], $this->record($editor, 'posts', $post['id'])['categoryIds']);
    }

    public function testLifecycleUsesTheExistingDeletePermissionAndDoesNotExposeReadData(): void
    {
        $editor = $this->editor();
        $term = $this->term($editor, 'tags', 'private-trash');
        $body = ['confirm' => true, 'usageRevision' => $term['usageRevision']];
        $permissions = self::getContainer()->get(\App\Tests\Support\BlogPermissions::class);
        $permissions->blogDelete = false;
        self::assertSame(403, $this->send($editor, 'POST', 'tags/' . $term['id'] . '/trash', $body)->getStatusCode());
        $permissions->blogDelete = true;
        self::assertSame(403, $editor->request('POST', '/api/admin/blog/tags/' . $term['id'] . '/trash', ['headers' => ['Origin' => 'https://foreign.invalid', 'Content-Type' => 'application/json'], 'json' => $body])->getStatusCode());
        self::assertSame(409, $this->send($editor, 'POST', 'tags/' . $term['id'] . '/trash', ['confirm' => true, 'usageRevision' => str_repeat('0', 64)])->getStatusCode());
        self::assertSame(422, $this->send($editor, 'POST', 'tags/' . $term['id'] . '/trash', $body + ['reassignTo' => null])->getStatusCode());
        $permissions->blogRead = false;
        $moved = $this->send($editor, 'POST', 'tags/' . $term['id'] . '/trash', $body);
        self::assertSame(200, $moved->getStatusCode());
        self::assertTrue($moved->toArray()['trashed']);

        foreach (['translations', 'items', 'categoryIds', 'tagIds', 'paths', 'rootLabels'] as $field) {
            self::assertSame([], $moved->toArray()[$field], $field);
        }
        self::assertMatchesRegularExpression('/^[a-f0-9]{64}$/D', $moved->toArray()['usageRevision']);
        self::assertStringNotContainsString('Private trash', $moved->getContent());
        $restored = $this->send($editor, 'POST', 'tags/' . $term['id'] . '/restore', ['confirm' => true, 'usageRevision' => $moved->toArray()['usageRevision']]);
        self::assertSame(200, $restored->getStatusCode());
        self::assertFalse($restored->toArray()['trashed']);
        self::assertSame([], $restored->toArray()['translations']);
    }

    public function testRestoreUnderATrashedParentMovesToTheTopAndLiveReorderingKeepsHiddenNodes(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'parent-hidden');
        $child = $this->term($editor, 'categories', 'child-hidden', ['parentId' => $parent['id']]);
        self::getContainer()->get(\App\Core\Blog\Application\BlogRepository::class)->trashTerm($parent['id'], true);
        self::getContainer()->get(\App\Core\Blog\Application\BlogRepository::class)->trashTerm($child['id'], true);
        $invalidParent = $this->send($editor, 'POST', 'categories', [...$this->translation('invalid-trash-parent'), 'parentId' => $parent['id']]);
        self::assertSame(422, $invalidParent->getStatusCode());
        self::assertSame('trash', $invalidParent->toArray(false)['violations'][0]['code']);
        $current = $this->record($editor, 'categories', $child['id']);
        $restored = $this->send($editor, 'POST', 'categories/' . $child['id'] . '/restore', ['confirm' => true, 'usageRevision' => $current['usageRevision']]);
        self::assertSame(200, $restored->getStatusCode(), $restored->getContent(false));
        self::assertNull($restored->toArray()['parentId']);
        self::assertSame('child-hidden', $restored->toArray()['paths']['en']);
        $rows = $editor->request('GET', '/api/admin/blog/categories')->toArray()['items'];
        $ids = array_values(array_column(array_filter($rows, static fn (array $row): bool => null === $row['parentId']), 'id'));
        self::assertSame(200, $this->send($editor, 'POST', 'categories/reorder', ['parentId' => null, 'ids' => array_reverse($ids)])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM tree_node WHERE id = ?', [$parent['id']]));
        self::assertTrue($this->record($editor, 'categories', $parent['id'])['trashed']);
    }

    public function testLiveSiblingPositionsIgnoreHiddenNodesAndRenameDoesNotMoveThem(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'ordered-parent');
        $first = $this->term($editor, 'categories', 'first', ['parentId' => $parent['id']]);
        $hidden = $this->term($editor, 'categories', 'hidden', ['parentId' => $parent['id']]);
        $last = $this->term($editor, 'categories', 'last', ['parentId' => $parent['id']]);
        self::assertSame(200, $this->send($editor, 'POST', 'categories/' . $hidden['id'] . '/trash', ['confirm' => true, 'usageRevision' => $hidden['usageRevision']])->getStatusCode());
        $current = $this->record($editor, 'categories', $last['id']);
        self::assertSame(1, $current['sortOrder']);
        $before = self::db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id');
        self::assertSame(200, $this->send($editor, 'PUT', 'categories/' . $last['id'], [...$this->translation('last-renamed'), 'sortOrder' => 1])->getStatusCode());
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'));
        $inserted = $this->term($editor, 'categories', 'inserted', ['parentId' => $parent['id'], 'sortOrder' => 1]);
        $live = array_values(array_filter($editor->request('GET', '/api/admin/blog/categories')->toArray()['items'], static fn (array $row): bool => $row['parentId'] === $parent['id']));
        self::assertSame([$first['id'], $inserted['id'], $last['id']], array_column($live, 'id'));
        self::assertSame([0, 1, 2], array_column($live, 'sortOrder'));
        self::assertSame(200, $this->send($editor, 'POST', 'categories/reorder', ['parentId' => $parent['id'], 'ids' => [$last['id'], $first['id'], $inserted['id']]])->getStatusCode());
        self::assertSame([$last['id'], $hidden['id'], $first['id'], $inserted['id']], self::db()->fetchFirstColumn('SELECT id FROM tree_node WHERE parent_id = ? ORDER BY lft', [$parent['id']]));
    }

    public function testPurgeCanRemoveAChildOfATrashedParentAndPreservesHiddenChildrenOfAPurgedParent(): void
    {
        $editor = $this->editor();
        $parent = $this->term($editor, 'categories', 'purge-parent');
        $first = $this->term($editor, 'categories', 'purge-first', ['parentId' => $parent['id']]);
        $second = $this->term($editor, 'categories', 'purge-second', ['parentId' => $parent['id']]);
        $blog = self::getContainer()->get(\App\Core\Blog\Application\BlogRepository::class);

        foreach ([$parent, $first, $second] as $term) {
            $blog->trashTerm($term['id'], true);
        }

        foreach ([$first, $parent] as $term) {
            $current = $this->record($editor, 'categories', $term['id']);
            self::assertSame(204, $this->remove($editor, 'categories', $term['id'], $current)->getStatusCode());
        }
        $remaining = $this->record($editor, 'categories', $second['id']);
        self::assertTrue($remaining['trashed']);
        self::assertNull($remaining['parentId']);
        $restored = $this->send($editor, 'POST', 'categories/' . $second['id'] . '/restore', ['confirm' => true, 'usageRevision' => $remaining['usageRevision']]);
        self::assertSame(200, $restored->getStatusCode());
        self::assertSame($second['id'], $restored->toArray()['id']);
        self::assertNull($restored->toArray()['parentId']);
    }

    /** @return array<string, mixed> */
    private function translation(string $slug): array
    {
        return ['translations' => [['locale' => 'en', 'name' => ucfirst($slug), 'slug' => $slug]]];
    }

    /** @param array<string, mixed> $extra
     * @return array<string, mixed> */
    private function term(Client $editor, string $kind, string $slug, array $extra = []): array
    {
        $response = $this->send($editor, 'POST', $kind, array_replace($this->translation($slug), $extra));
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @return array<string, mixed> */
    private function record(Client $editor, string $kind, string $id): array
    {
        return $editor->request('GET', '/api/admin/blog/' . $kind . '/' . $id)->toArray();
    }

    /** @param array<string, mixed> $record
     * @param array<string, string> $extra */
    private function remove(Client $editor, string $kind, string $id, array $record, array $extra = []): ResponseInterface
    {
        // Permanent-deletion contracts now enter Trash explicitly; keep stale-confirmation and child-policy refusals.
        if (false === $record['trashed']) {
            $options = ['confirm' => true, 'usageRevision' => $record['usageRevision']];

            foreach (['childPolicy', 'childParentId', 'confirmSlugChanges'] as $field) {
                if (array_key_exists($field, $extra)) {
                    $options[$field] = match ($extra[$field]) {
                        'true' => true, 'false' => false, '' => null, default => $extra[$field]
                    };
                }
            }
            $moved = $this->send($editor, 'POST', $kind . '/' . $id . '/trash', $options);

            if (200 !== $moved->getStatusCode()) {
                return $moved;
            }
            $record = $moved->toArray();
        }

        return $this->send($editor, 'DELETE', $kind . '/' . $id . '?' . http_build_query(['confirm' => 'true', 'usageRevision' => $record['usageRevision'], ...$extra]));
    }

    /** @return array<string, mixed> */
    private function post(): array
    {
        return ['status' => 'published', 'publishedAt' => '2020-01-01T00:00:00Z', 'translations' => [['locale' => 'en', 'title' => 'Taxonomy post', 'slug' => 'taxonomy-post', 'excerpt' => 'Synthetic excerpt', 'bodyMarkdown' => 'Synthetic body']]];
    }

    private function editor(Profile $profile = Profile::Editorial): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        $client = $this->client();
        self::signInAs($client, self::staff(uniqid('taxonomy-', true) . '@example.org', profiles: [$profile]));

        return $client;
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, '/api/admin/blog/' . $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $result = [];

        foreach (['blog_post', 'blog_post_translation', 'blog_term', 'blog_term_translation', 'blog_term_alias', 'tree_key', 'tree_node', 'fixture_load'] as $table) {
            $result[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        foreach (['blog_post_category', 'blog_post_tag'] as $table) {
            $result[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1, 2');
        }

        return $result;
    }
}
