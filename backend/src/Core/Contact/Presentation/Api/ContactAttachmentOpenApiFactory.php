<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\OpenApi\Factory\OpenApiFactoryInterface;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\PathItem;
use ApiPlatform\OpenApi\Model\Response;
use ApiPlatform\OpenApi\OpenApi;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** Documents the download of an attachment, a plain controller that API Platform does not know (#1027). */
#[AsDecorator('api_platform.openapi.factory')]
final readonly class ContactAttachmentOpenApiFactory implements OpenApiFactoryInterface
{
    public function __construct(#[AutowireDecorated] private OpenApiFactoryInterface $decorated)
    {
    }

    public function __invoke(array $context = []): OpenApi
    {
        $api = ($this->decorated)($context);
        $operation = new Operation(
            operationId: 'contact_attachment_download',
            responses: [
                '200' => new Response('The stored file as an attachment (nosniff, private, no-store, default-src none; sandbox).', content: new \ArrayObject(['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]])),
                '401' => new Response('Needs a session.'),
                '403' => new Response('Needs contact.read.'),
                '404' => new Response('No such attachment of this request; no further detail.'),
            ],
            summary: 'Downloads one attachment of a contact request (contact.read); the file is never rendered.',
            parameters: [
                new Parameter('id', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
                new Parameter('attachmentId', 'path', required: true, schema: ['type' => 'string', 'format' => 'uuid']),
            ],
        );
        $api->getPaths()->addPath('/api/admin/contact-requests/{id}/attachments/{attachmentId}', new PathItem(get: $operation, head: $operation->withOperationId('contact_attachment_head')));

        return $api;
    }
}
