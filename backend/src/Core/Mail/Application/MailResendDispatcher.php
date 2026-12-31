<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\NotificationRequest;

interface MailResendDispatcher
{
    public function dispatchResend(NotificationRequest $request, MailIntent $original): string;
}
