<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\MailTestBranding;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrandReader;

final readonly class DefaultMailTestBranding implements MailTestBranding
{
    public function __construct(private SiteBrandReader $brand, private OperatorMailFooter $footer)
    {
    }

    public function snapshot(): BrandingSnapshot
    {
        $site = ($this->brand)();
        $locales = $site instanceof \App\Core\Site\Application\SiteBrand ? $site->locales : ['en'];
        $locale = $site instanceof \App\Core\Site\Application\SiteBrand ? $site->defaultLocale : 'en';

        return new BrandingSnapshot($site instanceof \App\Core\Site\Application\SiteBrand ? $site->siteName : 'Website', $locale, $locales, $site instanceof \App\Core\Site\Application\SiteBrand ? $site->themePrimary : null, $site instanceof \App\Core\Site\Application\SiteBrand ? $site->themeSecondary : null, $site instanceof \App\Core\Site\Application\SiteBrand ? $site->themeTertiary : null, null, ($this->footer)($locales));
    }
}
