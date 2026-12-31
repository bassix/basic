<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\StarterSitemap;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class SystemSitemap implements StarterSitemap
{
    public function __construct(
        private PageDiscovery $discovery,
        #[Autowire('%app.content_model%')]
        private string $contentModel,
        private SiteLanguages $languages,
        private SiteRepository $site,
        private ModuleGate $modules,
        private ReservedPaths $reserved,
        private GetSite $getSite,
    ) {
    }

    public function sitemap(): array
    {
        $entries = $this->discovery->sitemap();
        $settings = $this->site->settings();

        if (!$settings instanceof Settings) {
            return $entries;
        }

        // Only published v4 owners can serve a root. Group Page and builtin owners into one alternate set.
        $groups = [];
        $pages = [];

        foreach ($entries as $entry) {
            if ('/' . $entry['locale'] === $entry['path']) {
                $groups['home'][$entry['locale']] = $entry['path'];
            } else {
                $pages[] = $entry;
            }
        }

        $home = $this->getSite->home($settings);

        if ('v4' !== $this->contentModel) {
            // ReadPages already lists the canonical Page when indexable. Only the fallback owns its root.
            foreach ($this->languages->enabled() as $locale) {
                if (!isset($home['paths'][$locale])) {
                    $groups['home'][$locale] = '/' . $locale;
                }
            }
        }
        $contact = $this->modules->isActive(ModuleRegistry::CONTACT);
        $legal = $this->site->operator() instanceof Operator;

        foreach ($this->languages->enabled() as $locale) {
            if ($home['starter']) {
                // The generated lists follow the same topic order in every language.
                foreach ($this->reserved->topicsForLocale($locale) as $index => $slug) {
                    $groups['topic-' . $index][$locale] = '/' . $locale . '/' . $slug;
                }
            }

            foreach (SystemPagePaths::forLocale($locale, $contact, $settings->legalTerms) as $page => $path) {
                if ($legal || 'contactForm' === $page) {
                    $groups[$page][$locale] = $path;
                }
            }
        }

        foreach ($groups as $paths) {
            $alternates = [];

            foreach ($paths as $locale => $path) {
                $alternates[] = ['locale' => $locale, 'path' => $path];
            }

            foreach ($alternates as $alternate) {
                $pages[] = $alternate + ['alternates' => $alternates];
            }
        }

        return $pages;
    }
}
