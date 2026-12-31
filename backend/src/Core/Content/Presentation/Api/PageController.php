<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PublishedPage;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

#[AsController]
final readonly class PageController
{
    public function __construct(private PageReader $pages, #[Autowire('%kernel.environment%')] private string $environment)
    {
    }

    public function __invoke(Request $request, string $locale, string $path = ''): JsonResponse
    {
        $started = hrtime(true);
        $page = $this->pages->byPath($locale, $path, $request->query->getInt('page', 1));

        if (!$page instanceof PublishedPage) {
            throw new NotFoundHttpException();
        }
        $response = new JsonResponse($page);
        $body = $response->getContent();
        $response->setPublic()->setMaxAge(60)->setEtag(hash('sha256', false === $body ? '' : $body));
        $response->headers->addCacheControlDirective('no-cache');
        $response->setVary('Accept');

        if ('prod' !== $this->environment) {
            $response->headers->set('Server-Timing', 'page;dur=' . number_format((hrtime(true) - $started) / 1_000_000, 2, '.', ''));
        }
        $response->isNotModified($request);

        return $response;
    }
}
