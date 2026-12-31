<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use App\Core\Content\Application\ContentModel;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

#[AsDecorator('api_platform.openapi.factory', priority: -90)]
final readonly class PageAdministrationOpenApiFactory implements OpenApiFactoryInterface
{
    private const array REVISION = ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'];

    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner, private ContentModel $model)
    {
    }
    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        if ('v4' !== $this->model->value) {
            return $api;
        }
        $list = $api->getPaths()->getPath('/api/admin/pages');

        if ($list instanceof PathItem && ($get = $list->getGet()) instanceof Operation) {
            $parameters = [];

            $term = ['type' => 'string', 'format' => 'uuid'];

            foreach (['category' => $term, 'tag' => $term, 'search' => ['type' => 'string', 'maxLength' => 120], 'type' => ['type' => 'string', 'enum' => ['page', 'post', 'listing', 'blog', 'news']], 'state' => ['type' => 'string', 'enum' => ['published', 'changes', 'scheduled', 'expired', 'draft', 'absent', 'not_planned']], 'language' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'status' => ['type' => 'string', 'enum' => ['trash']], 'sort' => ['type' => 'string', 'enum' => ['title', 'type', 'state', 'changed', 'publication']], 'direction' => ['type' => 'string', 'enum' => ['asc', 'desc']], 'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999], 'pageSize' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 100, 'default' => 25], 'locale' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]] as $name => $schema) {
                $parameters[] = new Parameter($name, 'query', description: 'sort' === $name ? 'Default publication for type=post, otherwise changed. Publication compares instants, missing dates last, then ID descending.' : '', schema: $schema);
            }
            $api->getPaths()->addPath('/api/admin/pages', $list->withGet($get->withParameters($parameters)->withDescription('Private paginated addressable Pages, Posts and Listings. With type=post and no language, draft, scheduled, published and expired use one dashboard state per post across languages and visibility dates. With a language, Status and Language apply together; search matches titles and excerpts, plus normalized stored block texts with content.read (also for counts), without loading bodies. Category and tag require type=post and blog.read. Both match direct term membership. Trash allows search, type and post term filters and requires page.delete. Includes nullable publishedAt, total (the entries of the view), activeTotal and trashTotal (outside and in the trash, both with search, type, category and tag; State and Language do not apply to the other view), fallbackLocale, language states, publicationRevision for all enabled languages, Structure selection, home/hasDescendants flags and timestamps. Publication instant descending then ID descending for type=post by default; changed descending for other types. Missing publication dates sort last; explicit sorting is retained.')));
        }
        $version = ['type' => 'integer', 'minimum' => 1, 'maximum' => 2147483646];
        $item = ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'version'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => $version]];
        $input = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'publicationRevision'], 'properties' => ['version' => $version, 'publicationRevision' => self::REVISION, 'confirmPaths' => ['type' => 'boolean', 'default' => false]]];

        foreach (['/api/admin/pages/{id}/trash' => 'Post', '/api/admin/pages/{id}/restore' => 'Post', '/api/admin/pages/{id}' => 'Delete', '/api/admin/pages/bulk' => 'Post'] as $path => $method) {
            $entry = $api->getPaths()->getPath($path);

            if (!$entry instanceof PathItem) {
                continue;
            }
            $operation = match ($method) {
                'Post'   => $entry->getPost(),
                'Delete' => $entry->getDelete(),
            };

            if (!$operation instanceof Operation) {
                continue;
            }
            $bulk = str_ends_with($path, '/bulk');
            $schema = $bulk ? $this->bulkSchema($item) : $input;
            $operation = $operation->withRequestBody(new RequestBody('Send the selected version for every action. Include publicationRevision except for publish. Keep both on retry. The confirmPaths flag acknowledges the paths returned by a previous conflict. JSON and matching Origin required.', new \ArrayObject(['application/json' => ['schema' => $schema]]), true))->withResponses([...($operation->getResponses() ?? []), '409' => new Response('version_conflict, route_collision (locale, path, pageId, pageTitle; RFC title remains Conflict), or paths_change with paths[{locale,from,to}]. A rejected item is unchanged.'), '422' => new Response('Invalid query or body.'), '403' => new Response('Forbidden without data; irreversible delete requires a fresh password.')])->withDescription($bulk ? 'Per-item locked transactions; returns items[{id,changed,reason,...conflictDetails}]. page.read permits the selection, page.delete is checked for trash/restore/delete and page.publish for withdraw and publish. Publishing a draft also requires page.write, content.read and media.publish for each selected release. Permanent delete declares body-aware route freshness and checks full authentication per item. A refusal never retries or changes another item.' : 'Requires page.delete. Trash takes every language offline and preserves contents and listing posts. Restore is atomic and makes translated started languages drafts, preserving absent/not_planned and draft snapshots. Only trashed pages can be deleted permanently; contents survive, children move up after paths_change confirmation. Permanent deletion requires a fresh password.');
            $api->getPaths()->addPath($path, match ($method) {
                'Post'   => $entry->withPost($operation),
                'Delete' => $entry->withDelete($operation),
            });
        }

        return $api;
    }

    /** @param array<string,mixed> $item
     * @return array<string,mixed> */
    private function bulkSchema(array $item): array
    {
        $draft = $item;
        $draft['required'] = ['id', 'version', 'locale', 'revision', 'checkRevision'];
        $draft['properties'] += [
            'locale'        => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']],
            'revision'      => ['type' => 'integer', 'minimum' => 0],
            'checkRevision' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            'releaseMedia'  => ['oneOf' => [
                ['type' => 'object', 'maxProperties' => 200, 'propertyNames' => ['format' => 'uuid'], 'additionalProperties' => ['type' => 'integer', 'minimum' => 1]],
                ['type' => 'array', 'maxItems' => 200, 'items' => $item, 'description' => 'Nested approvals require a fully authenticated session.'],
            ]],
        ];
        $item['required'][] = 'publicationRevision';
        $item['properties']['publicationRevision'] = self::REVISION;
        $items = ['type' => 'array', 'minItems' => 1, 'maxItems' => 100];

        return ['type' => 'object', 'additionalProperties' => false, 'required' => ['action', 'items'], 'properties' => [
            'action'       => ['type' => 'string', 'enum' => ['trash', 'restore', 'delete', 'withdraw', 'publish']],
            'items'        => $items,
            'confirmPaths' => ['type' => 'boolean', 'default' => false],
        ], 'if' => ['properties' => ['action' => ['const' => 'publish']]],
            'then' => ['properties' => ['items' => ['items' => $draft]]],
            'else' => ['properties' => ['items' => ['items' => $item]]],
        ];
    }
}
