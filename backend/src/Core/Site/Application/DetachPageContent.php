<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\ManagedPage;
use Symfony\Component\DependencyInjection\Attribute\AutowireServiceClosure;

/** Placements remain editable; deleted content cannot silently bind to another record or remain public. */
final readonly class DetachPageContent implements PageContentLifecycle
{
    public function __construct(private PageStore $pages, #[AutowireServiceClosure(PageRoutes::class)] private \Closure $routes, #[AutowireServiceClosure(PostPlacement::class)] private ?\Closure $placement = null)
    {
    }
    public function run(callable $work): mixed
    {
        return $this->pages->run($work);
    }
    public function placePost(string $id, array $translations, ?string $listingId, ?string $actor, callable $work, bool $delete): void
    {
        $this->placement()->write($id, $translations, $listingId, $actor, $work, $delete);
    }
    public function postPaths(string $id): array
    {
        return $this->placement()->paths($id);
    }
    public function supportsPostPlacement(): bool
    {
        return $this->placement()->enabled();
    }
    public function postPageLocales(string $id): array
    {
        return $this->supportsPostPlacement() ? array_keys($this->placement()->existing($id)->labels ?? []) : [];
    }
    public function fence(): void
    {
        $this->pages->fence();
    }
    public function remember(string $contentId): void
    {
        /** @var PageRoutes $routes */
        $routes = ($this->routes)();
        $routes->rememberContent($contentId);
    }
    public function isPlaced(string $contentId): bool
    {
        return array_any($this->pages->all(), static fn (ManagedPage $page): bool => $page->contentId === $contentId);
    }
    public function deleted(string $contentId): void
    {
        foreach ($this->pages->all() as $page) {
            if ($page->contentId !== $contentId) {
                continue;
            }
            $this->pages->save(new ManagedPage($page->id, $page->ownerId, $page->kind, $page->labels, $page->slugs, null, $page->members, $page->listing, $page->published, $page->version + 1, $page->includeSubListings));
        }
    }
    private function placement(): PostPlacement
    {
        return ($this->placement ?? throw new \LogicException())();
    }
}
