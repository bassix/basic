<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** One compiled snapshot supplies activation, the confirmation and the legal renderer. */
final class ProjectPrivacy
{
    /** @var array<string, string|null> */
    private array $invalidLocales = [];

    /**
     * @param array<string, array{texts: array<string, string>, providers: list<string>}> $disclosures
     * @param array<string, ProjectRetention>                                             $probes
     */
    public function __construct(
        private readonly SiteLanguages $languages,
        private readonly LegalMarkdown $markdown,
        private readonly array $disclosures = [],
        private readonly array $probes = [],
    ) {
    }

    /** @return array{texts: array<string, string>, providers: list<string>, version: string}|null */
    public function disclosure(string $id): ?array
    {
        $entry = $this->disclosures[$id] ?? null;

        return null === $entry ? null : $entry + ['version' => hash('sha256', json_encode([$id, $entry], \JSON_THROW_ON_ERROR))];
    }

    public function requireDisclosure(string $id): void
    {
        if (!$this->hasDisclosure($id)) {
            throw new Rejected(Rejection::ModuleDisclosureRequired);
        }
    }

    public function hasDisclosure(string $id): bool
    {
        return isset($this->probes[$id]) && [] !== $this->languages->enabled() && null === $this->invalidLocale($id);
    }

    public function validateTranslations(): void
    {
        foreach (array_keys($this->disclosures) as $id) {
            $locale = $this->invalidLocale($id);

            if (null !== $locale) {
                throw new \InvalidArgumentException("Invisible privacy fragment for $id in $locale.");
            }
        }
    }

    /** @return iterable<string> Separate blocks protect against an unclosed fence in the operator revision. */
    public function sections(string $locale, ModuleGate $gate): iterable
    {
        foreach ($this->disclosures as $id => $entry) {
            $text = $entry['texts'][$locale] ?? null;

            if (null === $text) {
                continue;
            }

            if ('' !== $text && ($gate->isActive($id) || $this->probes[$id]->hasStoredData($id))) {
                yield $text;
            }
        }
    }

    // Only the compiled text is immutable. Never cache a switch or a retention decision.
    private function invalidLocale(string $id): ?string
    {
        if (array_key_exists($id, $this->invalidLocales)) {
            return $this->invalidLocales[$id];
        }

        foreach ($this->languages->enabled() as $locale) {
            $text = $this->disclosures[$id]['texts'][$locale] ?? '';
            $visible = html_entity_decode(strip_tags($this->markdown->render($text)['html']), ENT_QUOTES|ENT_HTML5, 'UTF-8');

            if ('' === trim($text) || 1 !== preg_match('/[\p{L}\p{N}]/u', $visible)) {
                return $this->invalidLocales[$id] = $locale;
            }
        }

        return $this->invalidLocales[$id] = null;
    }
}
