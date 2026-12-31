<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Adapter of {@see MailLimitsReader} over the stored settings. */
final readonly class GetMailLimits implements MailLimitsReader
{
    public function __construct(private SiteRepository $site)
    {
    }

    public function __invoke(): ?MailLimits
    {
        $settings = $this->site->settings();

        return $settings instanceof \App\Core\Site\Domain\Settings ? new MailLimits(
            $settings->budgetQueueMax,
            $settings->budgetMailsPerHour,
        ) : null;
    }
}
