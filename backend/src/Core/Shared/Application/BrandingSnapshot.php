<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * The site as it looked when a mail job was created (R-95-52): name, theme seeds, logo URL and the locales that decide
 * the mail language, plus the optional versioned public operator footer. Waiting jobs keep this snapshot; later
 * changes to the settings or operator do not reach them. Older jobs without footer data keep the site-name footer.
 */
final readonly class BrandingSnapshot
{
    /** @param list<string> $locales */
    public function __construct(
        public string $siteName,
        public string $defaultLocale,
        public array $locales,
        public ?string $primary = null,
        public ?string $secondary = null,
        public ?string $tertiary = null,
        public ?string $logoUrl = null,
        public ?OperatorFooterSnapshot $operatorFooter = null,
    ) {
        if ('' === trim($siteName) || !\in_array($defaultLocale, $locales, true)) {
            throw new \InvalidArgumentException('A branding snapshot needs a site name and a default locale among its locales.');
        }
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return [...get_object_vars($this), 'operatorFooter' => $this->operatorFooter?->toArray()];
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        $string = static fn (string $key): string => \is_string($data[$key] ?? null) ? $data[$key] : throw new \InvalidArgumentException(\sprintf('Branding snapshot: "%s" must be a string.', $key));
        $optional = static fn (string $key): ?string => isset($data[$key]) ? $string($key) : null;
        $locales = [];

        foreach (\is_array($data['locales'] ?? null) ? $data['locales'] : [] as $locale) {
            $locales[] = \is_string($locale) ? $locale : throw new \InvalidArgumentException('Branding snapshot: locales must be strings.');
        }

        return new self($string('siteName'), $string('defaultLocale'), $locales, $optional('primary'), $optional('secondary'), $optional('tertiary'), $optional('logoUrl'), isset($data['operatorFooter']) ? OperatorFooterSnapshot::fromArray(\is_array($data['operatorFooter']) ? $data['operatorFooter'] : []) : null);
    }
}
