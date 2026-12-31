<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Site\Presentation\Api\GreetingProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/greeting', cacheHeaders: ['no_store' => true], description: 'Choose an international first name. Responses must not be cached.', provider: GreetingProvider::class)])]
final readonly class Greeting
{
    public function __construct(#[ApiProperty(required: true, openapiContext: ['maxLength' => 12, 'minLength' => 1])] public string $name)
    {
    }
}
