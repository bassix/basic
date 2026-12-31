<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Uri\WhatWg\Url;

/** Null keeps readiness available while refusing mutations on a misconfigured deployment. */
final readonly class PublicOrigin
{
    public ?string $value;

    public function __construct(
        #[Autowire(env: 'default::APP_PUBLIC_BASE_URL')]
        ?string $configured,
    ) {
        $url = Url::parse($configured ?? '');
        // A special URL serialises an empty path as "/". Compare its root with the original bytes plus that slash.
        $this->value = $url instanceof Url
            && \in_array($url->getScheme(), ['http', 'https'], true)
            && null === $url->getUsername() && null === $url->getPassword()
            && !str_starts_with((string) $url->getAsciiHost(), '[')
            && $url->withPath('/')->withQuery(null)->withFragment(null)->toAsciiString() === $configured . '/'
            ? $configured : null;
    }
}
