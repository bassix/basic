<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\ModulePrivacy;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\RetainedModuleData;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\UsagePrivacyText;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\Settings;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;

/** Uses the shipped first-party texts, never replaces an operator's published revision. */
final readonly class FirstPartyModulePrivacy implements ModulePrivacy
{
    /** @param iterable<RetainedModuleData> $retained */
    public function __construct(
        private LegalContent $templates,
        private UsagePrivacyText $usage,
        #[AutowireIterator('app.retained_module_data')]
        private iterable $retained,
        private SiteLanguages $languages = new SiteLanguages(),
    ) {
    }

    public function hasStoredData(string $module): bool
    {
        $probes = ModuleRegistry::all()[$module]->probes ?? [];

        foreach ($this->retained as $data) {
            if (\in_array($data::class, $probes, true) && $data->existsFor($module)) {
                return true;
            }
        }

        return false;
    }

    public function requireDisclosure(string $module): void
    {
        $definition = ModuleRegistry::all()[$module] ?? null;

        if (null === $definition) {
            return;
        }
        $privacy = $definition->privacy;
        $section = $definition->privacySection;

        if ((null === $privacy && ([] !== $definition->probes || [] !== $definition->erasers))
            || (Disclosure::Section === $privacy && null === $section)) {
            throw new Rejected(Rejection::ModuleDisclosureRequired);
        }

        if (null === $privacy) {
            return;
        }
        $statistics = Disclosure::Usage === $privacy ? $this->usage->templates(400, true) : [];

        foreach (Settings::LOCALES as $locale) {
            if (!$this->languages->allows($locale)) {
                continue;
            }
            $source = $this->templates->find($locale, 'privacy');
            $markdown = $source['markdown'] ?? '';

            if ('' === trim($markdown) || (Disclosure::Section === $privacy && !$section->presentIn($markdown))
                || (Disclosure::Usage === $privacy && '' === trim($statistics[$locale] ?? ''))) {
                throw new Rejected(Rejection::ModuleDisclosureRequired);
            }
        }
    }
}
