<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Content\Application\BaseContentSeed;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/** A build-out can replace $defaults through its existing config/project service override. */
final readonly class NavigationSeeder implements Seeder
{
    private const array DEFAULTS = [
        ['labels' => ['en' => 'Home', 'de' => 'Start', 'pl' => 'Strona główna', 'fr' => 'Accueil', 'es' => 'Inicio', 'nl' => 'Home', 'it' => 'Home'], 'type' => 'page', 'value' => ''],
        ['labels' => ['en' => 'Blog', 'de' => 'Blog', 'pl' => 'Blog', 'fr' => 'Blog', 'es' => 'Blog', 'nl' => 'Blog', 'it' => 'Blog'], 'type' => 'page', 'value' => 'blog'],
        ['labels' => ['en' => 'Contact', 'de' => 'Kontakt', 'pl' => 'Kontakt', 'fr' => 'Contact', 'es' => 'Contacto', 'nl' => 'Contact', 'it' => 'Contatti'], 'type' => 'page', 'value' => 'contact'],
    ];

    /** @param list<array{labels: array<string, string>, type: string, value: string}>|null $defaults */
    public function __construct(private NavigationStore $store, private Trees $trees, private PageStore $pages, private ?array $defaults = null, #[Autowire('%app.content_model%')] private string $contentModel = 'v3', #[Autowire(service: 'app.content.base_seed')] private ?BaseContentSeed $v4 = null)
    {
    }

    public function seed(): void
    {
        if ('v4' === $this->contentModel && null === $this->defaults) {
            $this->v4?->seed();

            return;
        }

        if (null !== $this->store->revision()) {
            return;
        }
        $this->pages->run(fn () => $this->trees->run(NavigationEntry::TREE, function (): void {
            $this->pages->fence();

            if (0 !== $this->store->revision()) {
                return;
            }

            if ([] !== $this->store->entries()) {
                throw new Rejected(Rejection::StoreUnavailable);
            }

            foreach ($this->defaults ?? self::DEFAULTS as $value) {
                $entry = new NavigationEntry(Uuid::v7()->toRfc4122(), $value['labels'], $value['type'], $value['value']);

                if (null === $this->defaults && 'blog' === $value['value']) {
                    $pageId = Uuid::v7()->toRfc4122();
                    $slugs = array_fill_keys(array_keys($value['labels']), ['slug' => 'blog', 'automatic' => true]);
                    $this->pages->save(new ManagedPage($pageId, $entry->id, 'listing', $value['labels'], $slugs, null, published: true));
                    $entry = new NavigationEntry($entry->id, $value['labels'], 'managed', $pageId);
                }
                $this->trees->insertChild(NavigationEntry::TREE, $entry->id);
                $this->store->save($entry);
            }
        }));
    }
}
