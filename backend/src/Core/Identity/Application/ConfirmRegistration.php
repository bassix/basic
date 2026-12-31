<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;

final readonly class ConfirmRegistration
{
    public function __construct(private RegistrationPolicy $policy, private CheckInvitation $check, private AcceptInvitation $accept)
    {
    }

    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] mixed $password, bool $checkOnly): void
    {
        $this->policy->requireOpen();

        if ($checkOnly) {
            ($this->check)($client, $token, LinkPurpose::Confirm);
        } else {
            ($this->accept)($client, $token, $password, LinkPurpose::Confirm, $this->policy->requireOpen(...));
        }
    }
}
