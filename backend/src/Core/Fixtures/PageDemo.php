<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Domain\Post;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\PostPlacement;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use Doctrine\ORM\EntityManagerInterface;

/** Fresh demo placements select only the records created by this explicit fixture import. */
final readonly class PageDemo
{
    private const string RECEIPT = 'demo-pages-v1';
    public function __construct(private PageStore $pages, private PostPlacement $placement, private Trees $trees, private NavigationSeeder $seed, private BlogRepository $blog, private EntityManagerInterface $entities, private PageRoutes $routes)
    {
    }

    /** @param list<string> $contentIds Only this fresh import, never the global content collection. */
    public function load(array $contentIds): bool
    {
        if (!$this->placement->enabled()) {
            return false;
        }
        $this->seed->seed();

        return $this->pages->run(function () use ($contentIds): bool {
            if (null !== $this->entities->find(FixtureLoad::class, self::RECEIPT)) {
                return false;
            }

            return $this->trees->run(NavigationEntry::TREE, function () use ($contentIds): bool {
                $this->pages->fence();
                $listing = array_find($this->pages->all(), static fn (ManagedPage $page): bool => 'listing' === $page->kind && 'blog' === ($page->slugs['en']['slug'] ?? null));

                if (!$listing instanceof ManagedPage) {
                    throw new \RuntimeException('The demo needs an available Blog listing.');
                }
                $select = [] === $listing->members;

                $posts = array_map(fn (string $id): Post => $this->blog->post($id) ?? throw new \RuntimeException('Missing imported demo content.'), $contentIds);
                usort($posts, static fn (Post $a, Post $b): int => $b->publishedAt <=> $a->publishedAt);

                foreach ($posts as $post) {
                    $translations = [];

                    foreach ($this->blog->postTranslations($post->id) as $row) {
                        $translations[$row->locale] = ['title' => $row->title, 'slug' => $row->slug];
                    }
                    $this->placement->place(NavigationEntry::TREE, $listing->ownerId, $post->id, $translations, $select ? $this->pages->get($listing->id) : null, null, null, allowSuffix: false);
                }
                $this->routes->paths(validateReserved: true);
                $this->entities->persist(new FixtureLoad(self::RECEIPT));
                $this->entities->flush();

                return true;
            });
        });
    }
}
