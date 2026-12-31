<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailAccountTestRecipientsState;

#[ApiResource(shortName: 'MailAccountTestRecipients', operations: [new Get(uriTemplate: '/admin/mail-account/test-recipients', defaults: ['_action' => 'mail.accounts.read'], stateless: false, provider: MailAccountTestRecipientsState::class)])]
final readonly class MailAccountTestRecipients
{
    /** @param list<string> $items */
    public function __construct(public array $items)
    {
    }
}
