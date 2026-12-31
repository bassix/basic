<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class ContentModel
{
    public function __construct(#[Autowire('%app.content_model%')] public string $value)
    {
        if (!\in_array($value, ['v3', 'v4'], true)) {
            throw new \InvalidArgumentException('Unknown content model.');
        }
    }

    public function requireV4(): void
    {
        if ('v4' !== $this->value) {
            throw new \LogicException('The v4 content model is disabled.');
        }
    }
}
