<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\OpenApi;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** API Platform cannot infer nested constructor collections; publish the one-level thread explicitly. */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class CommentOpenApiFactory implements OpenApiFactoryInterface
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
        $fields = [
            'id'        => ['type' => 'string', 'format' => 'uuid'],
            'name'      => ['type' => 'string'],
            'kind'      => ['type' => 'string'],
            'createdAt' => ['type' => 'string', 'format' => 'date-time'],
            'edited'    => ['type' => 'boolean'],
            'message'   => ['type' => 'string', 'description' => 'Plain text; never HTML.'],
            'replies'   => ['type' => 'array', 'maxItems' => 0, 'items' => new \ArrayObject()],
        ];
        $schemas['PublicCommentReply'] = $this->object($fields);
        $fields['replies'] = ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/PublicCommentReply']];
        $schemas['PublicCommentThread'] = $this->object($fields);
        $schemas['CommentCollection'] = $this->object([
            'state' => ['type' => 'string', 'enum' => ['open', 'customers', 'closed']],
            'count' => ['type' => 'integer', 'minimum' => 0, 'description' => 'Approved comments including visible replies.'],
            'page'  => [
                'type'        => 'integer', 'minimum' => 1,
                'description' => 'Requested page; beyond pages returns HTTP 404, as for public post listings.',
            ],
            'pages' => ['type' => 'integer', 'minimum' => 1],
            'items' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/PublicCommentThread']],
        ]);

        return $api;
    }

    /**
     * @param array<string, array<string, mixed>> $fields
     *
     * @return array<string, mixed>
     */
    private function object(array $fields): array
    {
        return ['type' => 'object', 'additionalProperties' => false, 'required' => array_keys($fields), 'properties' => $fields];
    }
}
