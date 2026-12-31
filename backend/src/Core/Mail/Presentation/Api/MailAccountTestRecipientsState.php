<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Mail\Presentation\Api\Resource\MailAccountTestRecipients;

/** @implements ProviderInterface<MailAccountTestRecipients> */
final readonly class MailAccountTestRecipientsState implements ProviderInterface
{
    public function __construct(private MailTestRecipientCatalog $recipients)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailAccountTestRecipients
    {
        return new MailAccountTestRecipients($this->recipients->recipients());
    }
}
