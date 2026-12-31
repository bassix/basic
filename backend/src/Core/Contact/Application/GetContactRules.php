<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\MailLimits;
use App\Core\Site\Application\MailLimitsReader;

final readonly class GetContactRules implements ContactRulesReader
{
    public function __construct(private ModuleSettings $settings, private MailLimitsReader $limits)
    {
    }

    public function __invoke(): ?ContactRules
    {
        $limits = ($this->limits)();

        if (!$limits instanceof MailLimits) {
            return null;
        }

        /** @var array{confirmation: bool, notifyOperator: bool, retentionDays: int} $values */
        $values = $this->settings->read(ModuleRegistry::CONTACT);

        return new ContactRules($values['confirmation'], $values['notifyOperator'], $values['retentionDays'], $limits->queueMax);
    }
}
