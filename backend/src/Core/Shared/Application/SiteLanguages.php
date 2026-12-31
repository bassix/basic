<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The languages this site offers publicly (parameter `app.locales`, set by a build-out in `config/project/services.yaml`).
 * The public API, sitemaps and alternates only know these; the admin keeps access to all stored content (#1022).
 */
final readonly class SiteLanguages
{
    /** @param list<string> $locales */
    public function __construct(#[Autowire('%app.locales%')] private array $locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])
    {
    }

    public function allows(string $locale): bool
    {
        return \in_array($locale, $this->locales, true);
    }

    /** @return list<string> */
    public function enabled(): array
    {
        return $this->locales;
    }

    public function first(): ?string
    {
        return $this->locales[0] ?? null;
    }
}
