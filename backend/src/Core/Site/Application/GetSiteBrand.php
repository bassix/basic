<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Adapter of {@see SiteBrandReader} over the stored settings. */
final readonly class GetSiteBrand implements SiteBrandReader
{
    public function __construct(private SiteRepository $site)
    {
    }

    public function __invoke(): ?SiteBrand
    {
        $settings = $this->site->settings(withPreferences: false);

        return $settings instanceof \App\Core\Site\Domain\Settings ? new SiteBrand(
            $settings->siteName,
            $settings->defaultLocale,
            $settings->locales,
            $settings->themePrimary,
            $settings->themeSecondary,
            $settings->themeTertiary,
            $settings->timezone,
        ) : null;
    }
}
