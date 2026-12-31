<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\PasswordConfirmProcessor;

#[ApiResource(shortName: 'PasswordConfirm', operations: [new Post(
    uriTemplate: '/login/confirm',
    defaults: ['_action' => 'me.update', '_fresh_password' => false],
    stateless: false,
    status: 204,
    openapi: new Operation(responses: ['204' => new Response('This session is now fully authenticated.'), '401' => new Response('No valid session.'), '422' => new Response('Wrong password or invalid input.'), '429' => new Response('Confirmation budget exceeded.')], summary: 'Confirms the password once for this remembered session.'),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: PasswordConfirmProcessor::class,
)])]
final readonly class PasswordConfirm
{
    public function __construct(#[ApiProperty(openapiContext: ['format' => 'password', 'maxLength' => 128])] public string $password)
    {
    }
}
