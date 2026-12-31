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

#[AsDecorator('api_platform.openapi.factory', priority: -100)]
final readonly class ContentAdministrationOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner, private ContentModel $model)
    {
    }
    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);

        if ('v4' !== $this->model->value) {
            return $api;
        }
        $list = $api->getPaths()->getPath('/api/admin/contents');

        if ($list instanceof PathItem && ($get = $list->getGet()) instanceof Operation) {
            $parameters = [];

            foreach (['search' => ['type' => 'string', 'maxLength' => 120], 'type' => ['type' => 'string', 'enum' => ['section']], 'usage' => ['type' => 'string', 'enum' => ['used', 'unused']], 'state' => ['type' => 'string', 'enum' => ['published', 'changes', 'draft']], 'language' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']], 'status' => ['type' => 'string', 'enum' => ['trash']], 'sort' => ['type' => 'string', 'enum' => ['name', 'changed', 'usage']], 'direction' => ['type' => 'string', 'enum' => ['asc', 'desc']], 'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999], 'pageSize' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 100, 'default' => 25], 'locale' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]] as $name => $schema) {
                $parameters[] = new Parameter($name, 'query', schema: $schema);
            }
            $api->getPaths()->addPath('/api/admin/contents', $list->withGet($get->withParameters($parameters)->withDescription('One read for the picker and Contents list. content.read required; trash additionally requires content.delete. Search matches normalized names and stored translated block values, never JSON keys or identifiers. State and Language apply to the same language. Trash accepts only Search. Sorted by newest change by default. Each item includes ordered blockTypes, languages, usedOnCount, usedOn (at most three pages) and usedOnMore. Page titles and paths additionally require page.read; the count is retained without it. No block bodies are loaded. total counts the view with all filters; activeTotal and trashTotal count outside and in the trash with the search, and the other view knows no further filter (trashTotal is zero without content.delete). Private no-store.')));
        }
        $schemas = $api->getComponents()->getSchemas();
        $version = ['type' => 'integer', 'minimum' => 1, 'maximum' => 2147483646];
        $name = ['type' => 'string', 'minLength' => 1, 'maxLength' => 120];
        $blocks = ['type' => 'array', 'minItems' => 1, 'maxItems' => 60, 'items' => ['$ref' => '#/components/schemas/EditorBlockInput']];
        $schemas['EditorContentCreate'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['name', 'type', 'blocks'], 'properties' => ['name' => $name, 'type' => ['type' => 'string', 'enum' => ['section']], 'blocks' => $blocks]];
        $schemas['EditorContentChange'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'name', 'blocks'], 'properties' => ['version' => $version, 'name' => $name, 'blocks' => $blocks]];
        $schemas['EditorContentCopy'] = ['type' => 'object', 'additionalProperties' => false, 'properties' => ['name' => $name]];
        $schemas['EditorContentVersion'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['version'], 'properties' => ['version' => $version]];
        $schemas['EditorContentBulkInput'] = ['type' => 'object', 'additionalProperties' => false, 'required' => ['action', 'items'], 'properties' => ['action' => ['type' => 'string', 'enum' => ['trash', 'restore', 'delete']], 'items' => ['type' => 'array', 'minItems' => 1, 'maxItems' => 100, 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'version'], 'properties' => ['id' => ['type' => 'string', 'format' => 'uuid'], 'version' => $version]]]]];

        foreach (['/api/admin/contents' => ['Post', 'EditorContentCreate'], '/api/admin/contents/{id}' => ['Put', 'EditorContentChange'], '/api/admin/contents/{id}/copy' => ['Post', 'EditorContentCopy'], '/api/admin/contents/{id}/trash' => ['Post', 'EditorContentVersion'], '/api/admin/contents/{id}/restore' => ['Post', 'EditorContentVersion'], '/api/admin/contents/{id}/delete' => ['Delete', 'EditorContentVersion'], '/api/admin/contents/bulk' => ['Post', 'EditorContentBulkInput']] as $key => [$method, $schema]) {
            $path = str_ends_with($key, '/delete') ? substr($key, 0, -7) : $key;
            $entry = $api->getPaths()->getPath($path);
            $operation = match ($method) {
                'Put' => $entry?->getPut(), 'Delete' => $entry?->getDelete(), default => $entry?->getPost()
            };

            if (!$entry instanceof PathItem || !$operation instanceof Operation) {
                continue;
            }
            $operation = $operation->withRequestBody(new RequestBody('JSON object and exact Origin required. Create/change/copy accept at most 8 MiB; lifecycle and bulk bodies at most 32,000 bytes. Block validation keeps the editor contract and the per-language 256 KiB limit.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]]), true))->withResponses([...($operation->getResponses() ?? []), '409' => new Response('version_conflict: saves carry conflicts[{scope:content,contentId,name,currentVersion}]; lifecycle actions carry currentVersion. state_conflict refuses editing/copying trash or deleting active content. Nothing is written on refusal.'), '422' => new Response('Validation paths start at name, type or blocks (no contents prefix). Newly attaching trash gives contents.<index>.contentId; a previously attached unchanged section may stay.'), '403' => new Response('Forbidden without data. Permanent delete requires a fresh password, including the body-aware bulk route.'), '429' => new Response('Per-account content save/copy budget exhausted; Retry-After is present.')])->withDescription('content.write for create/change/copy; these return id/version only, while detail requires content.read. Copy has new block IDs, no page placements or stored language states; default name ends in (copy). content.delete for trash/restore/delete; bulk uses content.read for selection and content.delete per item. Trash of trash and restore of active content return 200 with changed:false and reason already_trashed / not_trashed (also per bulk item). Trash and restore refresh stored drafts of the holding pages in the same transaction. Trash is immediately hidden on every public channel but keeps working placements. Restore resets started languages to draft, preserving not_planned, and removes previous public placements: each page must publish again. Permanent deletion removes blocks, texts, states, snapshots and every placement, preserving the other page contents. A separate locked transaction and exact result per bulk item; no retries. GET trash-check returns all affected pages and their publishedLanguages before confirmation, protected by content.read and additionally page.read for titles/paths. All responses are no-store.');
            $api->getPaths()->addPath($path, match ($method) {
                'Put' => $entry->withPut($operation), 'Delete' => $entry->withDelete($operation), default => $entry->withPost($operation)
            });
        }

        return $api;
    }
}
