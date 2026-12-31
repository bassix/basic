<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator('api_platform.openapi.factory')]
final readonly class PagesOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated, private ContentModel $model)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);

        if ('v4' !== $this->model->value) {
            return $api;
        }

        foreach (['posts', 'categories', 'tags', 'feed', 'sitemap'] as $kind) {
            $api->getPaths()->addPath('/api/' . $kind, new PathItem(get: new Operation(operationId: 'content_' . $kind . '_v4', responses: ['200' => new Response('Atom XML for feed, public JSON otherwise. Collections use items, total, page, pages; taxonomy items have language-specific counts.'), '404' => new Response('Unavailable language, module, listing or page beyond the last.')], summary: 'Published v4 ' . $kind . '; no-cache, ETag, blog module gate (pages stay in sitemap).', parameters: [new Parameter('locale', 'query', schema: ['type' => 'string']), new Parameter('listing', 'query', schema: ['type' => 'string']), new Parameter('category', 'query', schema: ['type' => 'string']), new Parameter('tag', 'query', schema: ['type' => 'string']), new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1])])));
        }
        $string = ['type' => 'string'];
        $alternate = ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'path'], 'properties' => ['locale' => $string, 'path' => $string]];
        $schemas = $api->getComponents()->getSchemas();
        $schemas['PublishedPageV4'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'type', 'locale', 'path', 'href', 'title', 'excerpt', 'seo', 'breadcrumbs', 'teaserMedia', 'publishedAt', 'tags', 'contents', 'children'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'], 'type' => [
                'type' => 'string',
                'enum' => ['page', 'post', 'listing', 'group'],
            ], 'locale' => $string, 'path' => $string, 'href' => $string, 'title' => [
                'type'      => 'string',
                'maxLength' => 200,
            ], 'excerpt' => ['type' => 'string', 'maxLength' => 300], 'teaserCaption' => ['type' => 'string', 'maxLength' => 2000], 'eyebrow' => [
                'type'      => 'string',
                'maxLength' => 200,
            ],
            'seo'         => ['type' => 'object', 'additionalProperties' => false, 'required' => ['title', 'description', 'noindex', 'nofollow', 'canonicalPath', 'alternates'], 'properties' => ['title' => $string, 'description' => $string, 'noindex' => ['type' => 'boolean'], 'nofollow' => ['type' => 'boolean'], 'hasHeadImage' => ['type' => 'boolean', 'description' => 'An unavailable head image still suppresses the site default; no private media identity is exposed.'], 'canonicalPath' => ['type' => ['string', 'null']], 'alternates' => ['type' => 'array', 'items' => $alternate], 'previousPath' => ['type' => ['string', 'null']], 'nextPath' => ['type' => ['string', 'null']]]],
            'tag'         => ['type' => ['object', 'null'], 'additionalProperties' => false, 'required' => ['alternates'], 'properties' => ['alternates' => ['type' => 'array', 'items' => $alternate]]],
            'breadcrumb'  => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['name', 'href'], 'properties' => ['name' => $string, 'href' => $string]]],
            'breadcrumbs' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['name', 'path'], 'properties' => ['name' => $string, 'path' => $string]]],
            'teaserMedia' => ['type' => ['object', 'null']], 'publishedAt' => ['type' => ['string', 'null'], 'format' => 'date-time'], 'categories' => ['type' => 'array', 'items' => ['type' => 'object']], 'tags' => ['type' => 'array', 'items' => ['type' => 'object']], 'children' => ['type' => 'array', 'items' => ['type' => 'object']],
            'topics'      => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'kind', 'locale', 'name', 'slug', 'path', 'count'], 'properties' => ['id' => $string, 'kind' => ['type' => 'string', 'enum' => ['category', 'tag']], 'locale' => $string, 'name' => $string, 'slug' => $string, 'path' => $string, 'count' => ['type' => 'integer', 'minimum' => 1]]]], 'listingPath' => ['type' => ['string', 'null']],
            'mode'        => ['type' => 'string', 'enum' => ['overview', 'redirect_first_child']], 'depth' => ['type' => 'string', 'enum' => ['first_level', 'all_levels']], 'redirectTo' => ['type' => ['string', 'null']], 'total' => ['type' => 'integer'], 'page' => ['type' => 'integer'], 'pages' => ['type' => 'integer'],
            'contents'    => ['type' => 'array', 'maxItems' => 20, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'zone', 'blocks'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'zone' => ['type' => 'string', 'enum' => ['main']], 'blocks' => ['type' => 'array', 'maxItems' => 60, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'type', 'fields'], 'properties' => ['id' => $string, 'type' => $string, 'variant' => $string, 'fields' => ['type' => 'object', 'description' => 'Only the registered block type fields, with sanitized HTML and public media projections.']]]]]]],
        ]];
        $api->getPaths()->addPath('/api/pages/{locale}/{path}', new PathItem(get: new Operation(operationId: 'publishedPageV4', tags: ['Page'], responses: [
            '200' => new Response('Published page and ordered published contents. Cache-Control: public, max-age=60, no-cache; ETag; Vary: Accept. Non-production only: Server-Timing: page;dur=milliseconds.', content: new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/PublishedPageV4']]])),
            '304' => new Response('The published representation has not changed.'), '404' => new Response('Unknown, unpublished or disabled-language address.'),
            '410' => new Response('The published page or post is in the trash. Cache-Control: no-store.'),
        ], summary: 'Read a published v4 page by its stored address.', description: 'Only with app.content_model=v4. An empty path addresses the home page at /api/pages/{locale}/. States, editor names, access settings and raw Markdown are never public. Address-history behavior follows in N5.', parameters: [new Parameter('locale', 'path', required: true, schema: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]), new Parameter('path', 'path', required: true, schema: ['type' => 'string', 'maxLength' => 16384]), new Parameter('page', 'query', description: 'Listing and group paging; ordinary pages ignore this parameter.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999])])));

        return $api;
    }
}
