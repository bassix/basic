<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailPreviewProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/mail-previews', defaults: ['_action' => 'admin.access'], stateless: false, provider: MailPreviewProvider::class),
    new Get(uriTemplate: '/admin/mail-previews/{template}/{locale}', uriVariables: ['template', 'locale'], defaults: ['_action' => 'admin.access'], requirements: ['template' => '[a-z_-]{1,32}', 'locale' => '[a-z]{2}'], stateless: false, provider: MailPreviewProvider::class),
])]
final readonly class MailPreview
{
    /**
     * @param list<string> $templates
     * @param list<string> $locales
     */
    public function __construct(public ?string $subject = null, public ?string $html = null, public ?string $text = null, public array $templates = [], public array $locales = [])
    {
    }
}
