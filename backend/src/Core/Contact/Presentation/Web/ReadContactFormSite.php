<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Web;

use App\Core\Contact\Application\ContactExtraFields;
use App\Core\Contact\Application\ContactStoreFailures;
use App\Core\Site\Application\SiteBrandReader;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The name and the languages of the site from the stored settings. While the database is away they come from the
 * configuration of the project, so a visitor without JavaScript gets the form back with what they typed (#3012).
 */
final readonly class ReadContactFormSite
{
    /** @param list<string> $locales */
    public function __construct(
        private SiteBrandReader $brand,
        private ContactExtraFields $extraFields,
        private ContactStoreFailures $failures,
        #[Autowire('%app.site_name%')]
        private string $name,
        #[Autowire('%app.default_locale%')]
        private string $defaultLocale,
        #[Autowire('%app.locales%')]
        private array $locales,
    ) {
    }

    public function __invoke(): ContactFormSite
    {
        [$name, $defaultLocale, $locales] = $this->whileAway(function (): array {
            $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');

            return [$brand->siteName, $brand->defaultLocale, $brand->locales];
        }, [$this->name, $this->defaultLocale, $this->locales]);

        // The fields of an extension are code, but a project may look up their options.
        return new ContactFormSite($name, $defaultLocale, $locales, $this->whileAway($this->extraFields->declared(...), []));
    }

    /**
     * @template T
     *
     * @param \Closure(): T $read
     * @param T             $configured
     *
     * @return T
     */
    private function whileAway(\Closure $read, mixed $configured): mixed
    {
        try {
            return $read();
        } catch (\Throwable $failure) {
            return $this->failures->isTemporary($failure) ? $configured : throw $failure;
        }
    }
}
