<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure;

use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\PageTargets;
use Symfony\Component\DependencyInjection\Attribute\AutowireServiceClosure;

/**
 * Managed Pages as the target of a block field of the kind `page`, from the route projection. The route projection is injected as a closure, because the content store
 * that renders blocks is itself a dependency of the route projection.
 */
final readonly class RoutedPageTargets implements PageTargets
{
    public function __construct(private PageStore $pages, #[AutowireServiceClosure(PageRoutes::class)] private \Closure $routes)
    {
    }

    public function exists(string $id): bool
    {
        return $this->pages->get($id) instanceof \App\Core\Site\Domain\ManagedPage;
    }

    /** The Pages a visitor can open in the language, by id: only a published Page with content in that language has an address.
     * @return array<string, array{href: string, title: string}> */
    public function public(string $locale): array
    {
        /** @var PageRoutes $routes */
        $routes = ($this->routes)();
        $paths = $routes->localizedPaths(true);
        $result = [];

        foreach ($this->pages->all() as $page) {
            if (isset($paths[$page->id][$locale], $page->labels[$locale])) {
                $result[$page->id] = ['href' => $paths[$page->id][$locale], 'title' => $page->labels[$locale]];
            }
        }

        return $result;
    }
}
