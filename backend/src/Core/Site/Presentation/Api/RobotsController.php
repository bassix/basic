<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use App\Core\Site\Application\GetSite;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

final readonly class RobotsController
{
    public function __construct(private GetSite $site, #[Autowire('%env(ROBOTS_NOINDEX)%')] private string $noindex)
    {
    }

    #[Route('/robots.txt', name: 'site_robots', methods: ['GET'])]
    public function __invoke(): Response
    {
        // The positive public projection validates the configured origin; never use a request Host.
        $origin = ($this->site)()['blog']['origin'] ?? null;
        $blocked = '0' !== $this->noindex || null === $origin;
        $body = "User-agent: *\nDisallow:" . ($blocked ? ' /' : '') . "\n";

        if (null !== $origin) {
            $body .= 'Sitemap: ' . $origin . "/sitemap.xml\n";
        }

        $response = new Response($body, null === $origin ? 503 : 200, [
            'Content-Type'  => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'no-store',
        ]);

        if ($blocked) {
            $response->headers->set('X-Robots-Tag', 'noindex, nofollow');
        }

        return $response;
    }
}
