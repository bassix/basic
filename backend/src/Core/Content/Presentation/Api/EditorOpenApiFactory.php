<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The one-save wire format is explicit; PageBlock keeps its existing translations/shared contract. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class EditorOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner, private ContentModel $model)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        $schemas = $api->getComponents()->getSchemas();

        if ('v4' !== $this->model->value) {
            foreach (['Me' => 'contentModel'] as $name => $field) {
                if (isset($schemas[$name])) {
                    $schema = $schemas[$name];
                    unset($schema['properties'][$field]);

                    if (isset($schema['required'])) {
                        $schema['required'] = array_values(array_diff($schema['required'], [$field]));
                    }
                    $schemas[$name] = $schema;
                }
            }

            return $api;
        }
        $uuid = ['type' => 'string', 'format' => 'uuid'];
        $version = ['type' => 'integer', 'minimum' => 1, 'maximum' => 2147483646];
        $date = ['type' => ['string', 'null'], 'format' => 'date-time'];
        $interfaceLocale = new Parameter('locale', 'query', 'Operator interface language for related page titles and paths; falls back to the site default and then an available translation. Independent of the selected content language.', schema: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]);
        $schemas['EditorBlockInput'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['type', 'version', 'shared', 'translations'], 'properties' => [
            'id' => $uuid, 'type' => ['type' => 'string'], 'version' => $version, 'shared' => ['type' => 'object'], 'translations' => ['type' => 'object', 'additionalProperties' => ['type' => 'object']], 'omittedIn' => ['type' => 'array', 'maxItems' => 7, 'items' => ['type' => 'string']], 'visibleFrom' => $date, 'visibleUntil' => $date,
        ]];
        $blocks = ['type' => 'array', 'minItems' => 1, 'maxItems' => 60, 'items' => ['$ref' => '#/components/schemas/EditorBlockInput']];
        $name = ['type' => 'string', 'minLength' => 1, 'maxLength' => 120];
        $schemas['EditorPlacementInput'] = ['oneOf' => [
            ['type' => 'object', 'additionalProperties' => false, 'required' => ['contentId'], 'properties' => ['contentId' => $uuid]],
            ['type' => 'object', 'additionalProperties' => false, 'required' => ['contentId', 'version', 'name', 'blocks'], 'properties' => ['contentId' => $uuid, 'version' => $version, 'name' => $name, 'blocks' => $blocks]],
            ['type' => 'object', 'additionalProperties' => false, 'required' => ['copyOf', 'name', 'blocks'], 'properties' => ['copyOf' => $uuid, 'name' => $name, 'blocks' => $blocks]],
            ['type' => 'object', 'additionalProperties' => false, 'required' => ['new'], 'properties' => ['new' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['name', 'type', 'blocks'], 'properties' => ['name' => $name, 'type' => ['type' => 'string', 'enum' => ['section']], 'blocks' => $blocks]]]],
        ]];
        $translation = ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'title'], 'properties' => [
            'locale' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'title' => [
                'type'      => 'string',
                'minLength' => 1,
                'maxLength' => 200,
            ], 'slug' => ['type' => 'string', 'maxLength' => 160], 'slugAutomatic' => [
                'type'    => 'boolean',
                'default' => true,
            ], 'excerpt' => ['type' => 'string', 'maxLength' => 300], 'teaserCaption' => ['type' => 'string', 'maxLength' => 2000], 'eyebrow' => [
                'type'      => 'string',
                'maxLength' => 200,
            ], 'seoTitle' => ['type' => 'string', 'maxLength' => 200], 'metaDescription' => [
                'type'      => 'string',
                'maxLength' => 160,
            ], 'noindex' => ['type' => 'boolean'], 'nofollow' => ['type' => 'boolean'],
        ]];
        $properties = ['translations' => ['type' => 'array', 'minItems' => 1, 'maxItems' => 7, 'items' => $translation], 'contents' => ['type' => 'array', 'maxItems' => 20, 'items' => ['$ref' => '#/components/schemas/EditorPlacementInput']], 'teaserMediaId' => ['type' => ['string', 'null'], 'format' => 'uuid'], 'publishedAt' => $date, 'visibleFrom' => $date, 'visibleUntil' => $date, 'categoryIds' => ['type' => 'array', 'maxItems' => 20, 'items' => $uuid], 'tagIds' => ['type' => 'array', 'maxItems' => 100, 'items' => $uuid], 'newTags' => ['type' => 'array', 'maxItems' => 100, 'items' => ['type' => 'string', 'maxLength' => 120]], 'listingType' => ['type' => 'string', 'enum' => ['blog', 'news']], 'members' => ['type' => 'array', 'maxItems' => 1000, 'items' => $uuid], 'includeSubListings' => ['type' => 'boolean', 'default' => true], 'confirmPaths' => ['type' => 'boolean', 'default' => false]];
        $properties['commentsOpen'] = [
            'type'        => 'boolean',
            'description' => 'Post only; page.write and the editor Save apply it. Omission retains an existing choice or uses the new-post default.',
        ];
        $schemas['EditorPageCreate'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['type', 'entry', 'translations', 'contents'], 'properties' => [...$properties, 'type' => ['type' => 'string', 'enum' => ['page', 'post', 'listing']], 'entry' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['root'], 'properties' => ['root' => ['type' => 'string', 'maxLength' => 64], 'parentId' => ['type' => ['string', 'null'], 'format' => 'uuid'], 'beforeId' => ['type' => ['string', 'null'], 'format' => 'uuid']]]]];
        $schemas['EditorPageCreate']['allOf'] = [
            ['if' => ['properties' => ['type' => ['enum' => ['page', 'listing']]]], 'then' => ['not' => ['anyOf' => [['required' => ['categoryIds']], ['required' => ['tagIds']], ['required' => ['newTags']]]]]],
        ];
        $schemas['EditorPageChange'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'translations', 'contents'], 'properties' => [...$properties, 'version' => $version]];
        $schemas['EditorPageChange']['description'] = 'Taxonomy members are optional and accepted only when the stored type is post. Type is immutable and is not sent on PUT.';
        $schemas['EditorPreviewInput'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'contents'], 'properties' => ['locale' => ['type' => 'string'], 'contents' => ['type' => 'array', 'maxItems' => 20, 'items' => ['oneOf' => [['type' => 'object', 'additionalProperties' => false, 'required' => ['contentId'], 'properties' => ['contentId' => $uuid]], ['type' => 'object', 'additionalProperties' => false, 'required' => ['blocks'], 'properties' => ['blocks' => $blocks]]]]]]];

        $schemas['EditorPageCopy'] = [
            'type'                 => 'object',
            'description'          => 'Send the source page version, destination entry and ordered content IDs with usedOnCount above one. Confirm again if sharing changes. Only ordinary pages can be copied. The result is a draft with independent addresses and no schedule.',
            'additionalProperties' => false,
            'required'             => ['entry', 'version', 'sharedIds'],
            'properties'           => [
                'entry'     => $schemas['EditorPageCreate']['properties']['entry'],
                'version'   => $version,
                'sharedIds' => ['type' => 'array', 'maxItems' => 20, 'uniqueItems' => true, 'items' => $uuid],
            ],
        ];

        foreach (['/api/admin/pages' => ['Post', 'EditorPageCreate'], '/api/admin/pages/{id}/copy' => ['Post', 'EditorPageCopy'], '/api/admin/pages/{id}' => ['Put', 'EditorPageChange'], '/api/admin/pages/preview' => ['Post', 'EditorPreviewInput']] as $path => [$method, $schema]) {
            $item = $api->getPaths()->getPath($path);
            $operation = 'Put' === $method ? $item?->getPut() : $item?->getPost();

            if (!$item instanceof \ApiPlatform\OpenApi\Model\PathItem || !$operation instanceof \ApiPlatform\OpenApi\Model\Operation) {
                continue;
            }
            $responses = $operation->getResponses() ?? [];
            $responses += ['403' => new Response('Required neutral permission or exact Origin missing.'), '429' => new Response('Per-actor save/preview budget exhausted; Retry-After is present.')];
            $responses['422'] = ($responses['422'] ?? new Response('Validation error.'))->withDescription('Bounded violations use dotted field paths: translations.de.title, contents.2.contentId and contents.0.blocks.0.version. Taxonomy members categoryIds, tagIds and newTags are accepted only for type post; types page and listing refuse them even when empty.');

            if ('EditorPreviewInput' !== $schema) {
                $responses['409'] = new Response('version_conflict carries conflicts[] with scope page or content and currentVersion; content conflicts also carry contentId/name. route_collision carries locale, full path, pageId and pageTitle (the other page name); the reserved RFC problem title remains the status text. paths_change carries paths[] of {locale, from, to}, where to is a string or null when the address goes offline; it requires explicit confirmPaths after displaying that list. Nothing is written on any conflict.');
                $operation = $operation->withParameters([...($operation->getParameters() ?? []), $interfaceLocale]);
            }
            $updated = $operation->withRequestBody(new RequestBody('JSON object, at most 8 MiB. Requires page.write and content.read; changed/new/copied contents require content.write; changing publishedAt requires page.publish. A post requires exactly one content. Working save does not publish bodies. Public post terms and dates, listing members and includeSubListings changes require page.publish. listingType is immutable after creation. Preview performs no domain writes and needs no password refresh. Responses are private no-store.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]]), true))->withResponses($responses);
            $api->getPaths()->addPath($path, 'Put' === $method ? $item->withPut($updated) : $item->withPost($updated));
        }

        foreach (['/api/admin/pages/{id}', '/api/admin/contents/{id}'] as $path) {
            $item = $api->getPaths()->getPath($path);

            if ($item instanceof \ApiPlatform\OpenApi\Model\PathItem && $item->getGet() instanceof \ApiPlatform\OpenApi\Model\Operation) {
                $parameters = [...($item->getGet()->getParameters() ?? []), $interfaceLocale];

                if ('/api/admin/pages/{id}' === $path) {
                    $parameters[] = new Parameter('copyParent', 'query', 'Use top or a parent entry UUID to preview copyPath for each enabled translation of an active page. Requires page.write. Creation checks availability again.', schema: ['type' => 'string', 'maxLength' => 36]);
                }
                $api->getPaths()->addPath($path, $item->withGet($item->getGet()->withParameters($parameters)));
            }
        }
        $picker = $api->getPaths()->getPath('/api/admin/contents');

        if ($picker instanceof \ApiPlatform\OpenApi\Model\PathItem && $picker->getGet() instanceof \ApiPlatform\OpenApi\Model\Operation) {
            $api->getPaths()->addPath('/api/admin/contents', $picker->withGet($picker->getGet()->withParameters([
                new Parameter('search', 'query', schema: ['type' => 'string', 'maxLength' => 120]), new Parameter('usage', 'query', schema: ['type' => 'string', 'enum' => ['used', 'unused']]), new Parameter('page', 'query', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999]), new Parameter('pageSize', 'query', schema: ['type' => 'integer', 'enum' => [25]]), $interfaceLocale,
            ])));
        }

        return $api;
    }
}
