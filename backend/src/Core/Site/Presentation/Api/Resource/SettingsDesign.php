<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use App\Core\Site\Presentation\Api\SettingsAdminState;

#[ApiResource(operations: [
    new Get(
        uriTemplate: '/admin/settings/design',
        defaults: ['_action' => 'settings.identity.read'],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        provider: SettingsAdminState::class,
    ),
    new Patch(
        uriTemplate: '/admin/settings/design',
        inputFormats: ['json' => ['application/merge-patch+json']],
        defaults: ['_action' => 'settings.identity.write', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
])]
final readonly class SettingsDesign
{
    /**
     * @param array<string, mixed> $theme
     */
    public function __construct(public array $theme)
    {
    }
}
