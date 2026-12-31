<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Shared\Application\NotificationRequest;

/** What one row of the decision table does once its mail may go out: the mail, and what is stored with it. */
final readonly class RegistrationStep
{
    /**
     * @param \Closure(): void $store          runs in the transaction of the mail
     * @param ?string          $registrationId the registration that was started or goes on
     * @param ?string          $noticeOwner    whose record a neutral notice belongs to
     */
    public function __construct(public NotificationRequest $mail, public \Closure $store, public ?string $registrationId = null, public ?string $noticeOwner = null)
    {
    }
}
