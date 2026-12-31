<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Domain\Settings;
use Symfony\Component\Uid\Uuid;

/** Explicit placements for editorial read-contract fixtures. */
trait ManagedPageFixtures
{
    private function fixtureListing(): ManagedPage
    {
        $pages = self::getContainer()->get(PageStore::class);

        foreach ($pages->all() as $page) {
            if ('listing' === $page->kind && 'blog' === ($page->slugs['en']['slug'] ?? null)) {
                return $page;
            }
        }

        return $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', function () use ($pages): ManagedPage {
            $pages->fence();
            $id = Uuid::v7()->toRfc4122();
            $owner = Uuid::v7()->toRfc4122();
            $labels = array_fill_keys(Settings::LOCALES, 'Blog');
            $page = new ManagedPage($id, $owner, 'listing', $labels, array_fill_keys(Settings::LOCALES, ['slug' => 'blog', 'automatic' => true]), null, published: true);
            self::getContainer()->get(Trees::class)->insertChild('nav:main', $owner);
            self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($owner, $labels, 'managed', $id));
            $pages->save($page);

            return $page;
        }));
    }

    private function removePlacement(Client $admin, string $id): void
    {
        $state = $admin->request('GET', '/api/admin/pages')->toArray();
        $owner = array_find($state['pages'], static fn (array $page): bool => $page['contentId'] === $id)['ownerId'];
        $url = '/api/admin/content/' . $id . '/placements/' . $owner . '?revision=' . $state['revision'] . '&routesRevision=' . $state['routesRevision'] . '&confirm=true&confirmPaths=true&confirmMembershipRemoval=true';
        $removed = $admin->request('DELETE', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => []]);
        self::assertSame(204, $removed->getStatusCode(), $removed->getContent(false));
    }

    private function fixtureContentPage(string $id, bool $showInMenu = false): string
    {
        $listing = $this->fixtureListing();
        $pages = self::getContainer()->get(PageStore::class);

        foreach ($pages->all() as $page) {
            if ($page->contentId === $id) {
                if ($showInMenu) {
                    $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', function () use ($pages, $page): void {
                        $pages->fence();
                        self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($page->ownerId, $page->labels, 'managed', $page->id, visible: true));
                    }));
                }

                return $page->id;
            }
        }

        return $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', function () use ($listing, $pages, $id): string {
            $pages->fence();
            $labels = $slugs = [];

            foreach (self::getContainer()->get(BlogRepository::class)->postTranslations($id) as $row) {
                $labels[$row->locale] = $row->title;
                $slugs[$row->locale] = ['slug' => $row->slug, 'automatic' => false];
            }
            $pageId = Uuid::v7()->toRfc4122();
            $owner = Uuid::v7()->toRfc4122();
            self::getContainer()->get(Trees::class)->insertChild('nav:main', $owner, $listing->ownerId);
            self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($owner, $labels, 'managed', $pageId));
            $pages->save(new ManagedPage($pageId, $owner, 'page', $labels, $slugs, $id));
            $pages->save(new ManagedPage($listing->id, $listing->ownerId, 'listing', $listing->labels, $listing->slugs, null, [...$listing->members, $pageId], $listing->listing, true, $listing->version + 1));

            return $pageId;
        }));
    }
}
