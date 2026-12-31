<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** Private shapes belong only to admin operations; publication uses the independent public allowlist. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class AdminCommentOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $inner)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->inner)($context);
        $schemas = $api->getComponents()->getSchemas();

        if (!$schemas instanceof \ArrayObject) {
            return $api;
        }
        $string = ['type' => 'string'];
        $nullable = ['type' => ['string', 'null']];
        $integer = ['type' => 'integer'];
        $id = ['type' => 'string', 'format' => 'uuid'];
        $schemas['AdminComment'] = $this->object([
            'id'         => $id,
            'status'     => $string,
            'name'       => $string,
            'email'      => $nullable,
            'kind'       => $string,
            'accountId'  => $nullable,
            'message'    => $string,
            'parentName' => $nullable,
            'post'       => $id,
            'postTitle'  => $string,
            'address'    => $nullable,
            'postGone'   => ['type' => 'boolean'],
            'locale'     => $string,
            'createdAt'  => ['type' => 'string', 'format' => 'date-time'],
            'statusAt'   => ['type' => 'string', 'format' => 'date-time'],
            'statusBy'   => $nullable,
        ]);
        $items = ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/AdminComment']];
        $schemas['AdminCommentCollection'] = $this->object([
            'items'  => $items,
            'total'  => $integer,
            'page'   => $integer,
            'pages'  => $integer,
            'counts' => ['type' => 'object', 'additionalProperties' => $integer],
        ]);
        $schemas['AdminCommentDetail'] = $this->object([
            'comment' => ['$ref' => '#/components/schemas/AdminComment'], 'thread' => $items,
        ]);
        $schemas['AdminCommentBulk'] = $this->object(['items' => [
            'type' => 'array', 'items' => $this->object([
                'id' => $id, 'changed' => ['type' => 'boolean'], 'reason' => $nullable,
            ]),
        ]]);
        $schemas['AdminCommentBulkInput'] = $this->object([
            'action' => $string,
            'items'  => [
                'type'  => 'array', 'minItems' => 1, 'maxItems' => 100,
                'items' => $this->object(['id' => $id, 'status' => $string]),
            ],
        ]);
        $schemas['AdminCommentReplyInput'] = [
            'type'       => 'object', 'additionalProperties' => false, 'required' => ['message', 'status'],
            'properties' => [
                'message' => ['type' => 'string', 'minLength' => 2, 'maxLength' => 2000],
                'status'  => $string,
                'as'      => ['type' => 'string', 'enum' => ['site', 'own'], 'default' => 'site'],
                'approve' => ['type' => 'boolean', 'default' => false],
            ],
        ];
        $this->operations($api);

        return $api;
    }

    private function operations(OpenApi $api): void
    {
        foreach (['/api/admin/comments', '/api/admin/comments/{id}'] as $path) {
            $item = $api->getPaths()->getPath($path);
            $get = $item?->getGet();

            if (!$item instanceof PathItem || !$get instanceof Operation) {
                continue;
            }
            $parameters = $get->getParameters() ?? [];

            if ('/api/admin/comments' === $path) {
                foreach (['view', 'customer', 'member', 'search', 'language', 'author', 'post', 'page', 'pageSize'] as $name) {
                    $numeric = \in_array($name, ['page', 'pageSize'], true);
                    $parameters[] = new Parameter(name: $name, in: 'query', schema: ['type' => $numeric ? 'integer' : 'string']);
                }
            }
            $description = 'comments.read; private no-store, including failures. Available for privacy duties while off.';
            $api->getPaths()->addPath($path, $item->withGet($get->withParameters($parameters)->withDescription($description)));
        }

        foreach (['/api/admin/comments/bulk' => 'Bulk', '/api/admin/comments/{id}/replies' => 'Reply'] as $path => $kind) {
            $item = $api->getPaths()->getPath($path);
            $post = $item?->getPost();

            if (!$item instanceof PathItem || !$post instanceof Operation) {
                continue;
            }
            $content = new \ArrayObject(['application/json' => [
                'schema' => ['$ref' => '#/components/schemas/AdminComment' . $kind . 'Input'],
            ]]);
            $description = 'JSON object, at most 32,000 bytes; matching Origin and session. No-store.';
            $description .= 'Bulk' === $kind
                ? ' comments.read for selection; comments.moderate per reversible action; comments.delete and fresh password'
                    . ' for permanent deletion of trash, also while off. Actions: approve, unapprove, spam, not_spam, trash,'
                    . ' restore, delete. Independent transactions return changed or state_conflict, post_gone, forbidden, unknown.'
                    . ' No automatic retries. Restore of approved becomes pending; deleting parents preserves replies.'
                : ' comments.moderate; status is the state seen. Pending needs approve:true. Attaches to the root.'
                    . ' Site name by default; own stored display name only by choice; never an address fallback.';
            $responses = [
                ...($post->getResponses() ?? []),
                '403' => new Response('Missing permission, foreign origin or password_confirmation_required.'),
                '409' => new Response('state_conflict or post_gone. Nothing changed.'),
                '422' => new Response('Invalid body or message, or as: display_name_required; no values echoed.'),
                '503' => new Response('store_unavailable; busy moderation fence or database. Retry-After; no automatic retry.'),
            ];
            $operation = $post->withDescription($description)->withResponses($responses);
            $operation = $operation->withRequestBody(new RequestBody(content: $content, required: true));
            $api->getPaths()->addPath($path, $item->withPost($operation));
        }
    }

    /** @param array<string, array<string, mixed>> $fields
     * @return array<string, mixed>
     */
    private function object(array $fields): array
    {
        return ['type' => 'object', 'additionalProperties' => false, 'required' => array_keys($fields), 'properties' => $fields];
    }
}
