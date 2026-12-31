<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Published Site read contract (#554): the site brand as mails and pages need it. An immutable snapshot, never the
 * `Settings` entity; a later change of the settings does not reach a snapshot already taken.
 */
final readonly class SiteBrand
{
    /** @param list<string> $locales */
    public function __construct(
        public string $siteName,
        public string $defaultLocale,
        public array $locales,
        public ?string $themePrimary,
        public ?string $themeSecondary,
        public ?string $themeTertiary,
        public string $timezone = 'UTC',
    ) {
    }
}
