<?php

declare(strict_types=1);

namespace App\Core\Blog\Presentation\Api;

use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\StarterSitemap;
use App\Core\Site\Application\ProjectSitemapReader;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

/** Public StarterSitemap sitemap entries use the configured origin, never the request's Host header. */
final readonly class BlogSitemapController
{
    public function __construct(
        private StarterSitemap $starter,
        #[Autowire('%env(APP_PUBLIC_BASE_URL)%')]
        private string $publicBaseUrl,
        private ?PageStructure $v4 = null,
        private ?ProjectSitemapReader $project = null,
    ) {
    }

    #[Route('/sitemap.xml', name: 'site_sitemap_xml', methods: ['GET'])]
    #[Route('/api/blog/sitemap.xml', name: 'blog_sitemap_xml', methods: ['GET'])]
    public function __invoke(Request $request): Response
    {
        $base = rtrim($this->publicBaseUrl, '/');
        $escape = static fn (string $value): string => htmlspecialchars($value, \ENT_XML1|\ENT_QUOTES, 'UTF-8');
        $xml = '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">';

        $entries = $this->starter->sitemap();

        foreach ($this->project?->appendTo($entries) ?? $entries as $entry) {
            $xml .= '<url><loc>' . $escape($base . $entry['path']) . '</loc>';
            $default = null;

            foreach ($entry['alternates'] as $alternate) {
                $href = $escape($base . $alternate['path']);
                $xml .= '<xhtml:link rel="alternate" hreflang="' . $escape($alternate['locale']) . '" href="' . $href . '"/>';

                if (null === $default || 'en' === $alternate['locale']) {
                    $default = $href;
                }
            }

            if (null !== $default) {
                $xml .= '<xhtml:link rel="alternate" hreflang="x-default" href="' . $default . '"/>';
            }
            $xml .= '</url>';
        }
        $response = new Response($xml . '</urlset>', headers: ['Content-Type' => 'application/xml; charset=UTF-8']);
        $response->setPublic()->setMaxAge(60)->setEtag(hash('sha256', $xml));

        if (true === $this->v4?->enabled()) {
            $response->headers->addCacheControlDirective('no-cache');
        }
        $response->isNotModified($request);

        return $response;
    }
}
