<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\SiteLanguages;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/**
 * Resolves project entries against the build-out's publication registry before writing XML.
 *
 * @phpstan-import-type SitemapRoute from SitemapEntries
 */
final readonly class ProjectSitemap implements ProjectSitemapReader
{
    private ReservedPaths $corePaths;

    /** @param iterable<SitemapEntries> $sources
     * @param array<string, mixed> $publicRoutes
     */
    public function __construct(
        #[AutowireIterator('app.sitemap_entries')]
        private iterable $sources,
        private SiteLanguages $languages,
        private LoggerInterface $logger,
        private ReservedPaths $reservedPaths,
        #[Autowire('%app.sitemap.public_project_routes%')]
        private array $publicRoutes,
    ) {
        $this->corePaths = new ReservedPaths();
    }

    public function appendTo(array $starter): array
    {
        $seen = [];

        foreach ($starter as $entry) {
            $seen[rawurldecode($entry['path'])] = true;
        }

        foreach ($this->sources as $source) {
            foreach ($source->entries() as $entry) {
                if (!$this->languages->allows($entry['locale'])) {
                    continue;
                }

                $path = $this->resolve($entry);
                $alternates = $this->alternates($entry['alternates']);

                if (null === $path || null === $alternates) {
                    $this->logger->warning('Rejected invalid project sitemap entry.', []);

                    continue;
                }

                if (!isset($seen[$path])) {
                    $starter[] = ['path' => $path, 'locale' => $entry['locale'], 'alternates' => $alternates];
                    $seen[$path] = true;
                }
            }
        }

        return $starter;
    }

    /** @param list<SitemapRoute> $alternates
     *
     * @return list<array{locale: string, path: string}>|null
     */
    private function alternates(array $alternates): ?array
    {
        $output = [];

        foreach ($alternates as $alternate) {
            if (!$this->languages->allows($alternate['locale'])) {
                continue;
            }

            $path = $this->resolve($alternate);

            if (null === $path) {
                return null;
            }

            $output[] = ['locale' => $alternate['locale'], 'path' => $path];
        }

        return $output;
    }

    /** @param SitemapRoute $location */
    private function resolve(array $location): ?string
    {
        $route = $this->publicRoutes[$location['route']] ?? null;
        $published = \is_array($route) ? ($route[$location['locale']] ?? null) : null;

        if (!\is_array($published) || !\is_string($pattern = $published['path'] ?? null)) {
            return null;
        }

        $slug = $location['slug'] ?? null;
        $hasSlug = str_ends_with($pattern, '/{slug}');
        $fixed = $hasSlug ? substr($pattern, 0, -7) : $pattern;

        if (\strlen($fixed) > 160 || !array_all(explode('/', $fixed), $this->isSlug(...))
            || $this->corePaths->contains($fixed) || !$this->reservedPaths->contains($fixed)) {
            return null;
        }

        if ($hasSlug) {
            $allowed = $published['published_slugs'] ?? null;

            if (null === $slug || !$this->isSlug($slug) || !\is_array($allowed) || !\in_array($slug, $allowed, true)) {
                return null;
            }
        } elseif (null !== $slug) {
            return null;
        }

        return '/' . $location['locale'] . '/' . $fixed . (null === $slug ? '' : '/' . $slug);
    }

    private function isSlug(string $value): bool
    {
        return \strlen($value) <= 64 && 1 === preg_match('/^[a-z]{1,16}(?:-[a-z0-9]{1,16})*$/D', $value)
            && 1 !== preg_match('/^[a-f0-9]{32,}$/D', str_replace('-', '', $value));
    }
}
