<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** Apply the same editor contract after the model-specific operations have been built. */
#[AsDecorator('api_platform.openapi.factory', priority: -150)]
final readonly class LocalizedOpenApiFactory implements OpenApiFactoryInterface
{
    private const array SAVES = [
        'blog/categories', 'blog/tags', 'blog/posts', 'blog/category-roots', 'navigation', 'navigation/roots',
        'structure', 'structure/roots', 'pages', 'contents', 'newsletter/lists', 'mail-account', 'media',
    ];

    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        foreach ($api->getPaths()->getPaths() as $path => $item) {
            if (!str_starts_with($path, '/api/admin/')) {
                continue;
            }
            $route = substr($path, \strlen('/api/admin/'));
            $base = explode('/{', $route)[0];

            foreach (['Put' => $item->getPut(), 'Post' => $item->getPost(), 'Patch' => $item->getPatch(), 'Delete' => $item->getDelete()] as $method => $operation) {
                if (!$operation instanceof Operation) {
                    continue;
                }
                $save = 'Delete' !== $method && \in_array($base, self::SAVES, true)
                    && ('Post' !== $method || ($route === $base && 'media' !== $base));
                $structure = ('Delete' === $method && 'blog/tags/{id}' === $route)
                    || 1 === preg_match('~^(?:blog/categories/\{id\}(?:/trash|/restore)?|blog/tags/\{id\}/merge|(?:navigation|structure)/roots/\{key\}/remove|(?:navigation|pages|structure)/\{id\}(?:/move)?|pages/bulk|content/\{id\}/placements/\{entryId\})$~D', $route);
                $responses = $operation->getResponses() ?? [];
                $description = $operation->getDescription() ?? '';

                if ($save) {
                    $description .= ' Disabled languages keep stored values on omission, empty input (including null) or an unchanged echo. New or differing non-empty values return 422 without saving.';
                    $responses += [422 => new Response('Invalid input or a disabled language edit.')];
                }

                if ($structure) {
                    $description .= ' A structural change that would alter a disabled language address returns 409 with locale and pageId (conflicting entry ID). Confirmation cannot override this refusal. The entire operation is refused.';
                    $responses += [409 => new Response('Address conflict in a disabled language.')];
                }

                if ($save || $structure) {
                    $operation = $operation->withDescription(trim($description))->withResponses($responses);
                    $item = match ($method) {
                        'Put'    => $item->withPut($operation),
                        'Post'   => $item->withPost($operation),
                        'Patch'  => $item->withPatch($operation),
                        'Delete' => $item->withDelete($operation),
                    };
                }
            }
            $api->getPaths()->addPath($path, $item);
        }

        return $api;
    }
}
