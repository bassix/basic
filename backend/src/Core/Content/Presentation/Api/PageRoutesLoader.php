<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use App\Core\Content\Application\ContentModel;
use Symfony\Component\Config\Loader\Loader;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;

/** Compile the new route only when the build-time switch is on; v3 retains its resource unchanged. */
#[AutoconfigureTag('routing.loader')]
final class PageRoutesLoader extends Loader
{
    public function __construct(private readonly ContentModel $model)
    {
        parent::__construct();
    }

    public function load(mixed $resource, ?string $type = null): RouteCollection
    {
        $routes = new RouteCollection();

        if ('v4' === $this->model->value) {
            $routes->add('content_page_v4', new Route('/api/pages/{locale}/{path}', ['_controller' => PageController::class, 'path' => ''], ['locale' => 'en|de|pl|fr|es|nl|it', 'path' => '.*'], methods: ['GET']), 20);

            foreach (['posts', 'categories', 'tags', 'feed', 'sitemap'] as $kind) {
                $routes->add('content_' . $kind . '_v4', new Route('/api/' . $kind, ['_controller' => PostsController::class, 'kind' => $kind], methods: ['GET']), 20);
            }
        }

        return $routes;
    }

    public function supports(mixed $resource, ?string $type = null): bool
    {
        return 'content_v4' === $type;
    }
}
