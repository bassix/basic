<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use App\Core\Site\Presentation\Api\SettingsAdminState;

#[ApiResource(operations: [
    new Get(
        uriTemplate: '/admin/settings/legal',
        defaults: ['_action' => 'settings.content.read'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        provider: SettingsAdminState::class,
    ),
    new Patch(
        uriTemplate: '/admin/settings/legal',
        inputFormats: ['json' => ['application/merge-patch+json']],
        defaults: ['_action' => 'settings.content.write', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
])]
final readonly class SettingsLegal
{
    /**
     * @param array<string, mixed> $legal
     * @param array<string, mixed> $cookieNotice
     */
    public function __construct(public array $legal, public array $cookieNotice)
    {
    }
}
