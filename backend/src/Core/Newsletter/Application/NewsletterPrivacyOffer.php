<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Shared\Application\NewsletterAvailability;
use App\Core\Shared\Application\PrivacyOffer;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class NewsletterPrivacyOffer implements PrivacyOffer
{
    public function __construct(private NewsletterAvailability $newsletter)
    {
    }

    public function offered(string $module): ?bool
    {
        return ModuleRegistry::NEWSLETTER === $module ? $this->newsletter->canSend() : null;
    }
}
