<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Framework and project prefixes, plus exact localized routes of the enabled starter. */
final readonly class ReservedPaths
{
    /** @var list<string> */
    private array $segments;

    /**
     * @param array<array-key, mixed>     $paths
     * @param array<string, list<string>> $topics
     */
    public function __construct(
        #[Autowire('%app.pages.reserved_paths%')]
        array $paths = [],
        #[Autowire('%app.starter_presentation%')]
        private bool $presentation = false,
        #[Autowire('%app.starter_topic_paths%')]
        private array $topics = [],
    ) {
        if (!array_is_list($paths)) {
            throw new \InvalidArgumentException('app.pages.reserved_paths must be a list of lower-case path segments.');
        }

        foreach ($paths as $path) {
            if (!\is_string($path) || \strlen($path) > 160 || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $path)) {
                throw new \InvalidArgumentException('app.pages.reserved_paths entries must be non-empty lower-case ASCII path segments without slashes (at most 160 characters).');
            }
        }
        $this->segments = array_values(array_unique([...PageRoutes::RESERVED, ...$paths]));
    }

    /** @return list<string> */
    public function topicsForLocale(string $locale): array
    {
        return $this->presentation ? ($this->topics[$locale] ?? []) : [];
    }

    public function contains(string $path, ?string $locale = null): bool
    {
        return \in_array(explode('/', $path, 2)[0], $this->segments, true)
            || (null !== $locale && \in_array($path, $this->topicsForLocale($locale), true));
    }
}
