<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Site settings for `GET /api/site`. SiteProvider adds insights.enabled from the active module list. */
final readonly class GetSite
{
    public function __construct(
        private SiteRepository $site,
        private string $publicBaseUrl = '',
        private ?PageRoutes $routes = null,
        private ?\App\Core\Content\Application\HomeAddresses $homes = null,
        private ?\App\Core\Shared\Application\UsagePolicy $usage = null,
    ) {
    }

    /**
     * @return array{
     *     defaultShareImage: ?string,
     *     siteName: string,
     *     defaultLocale: string,
     *     locales: list<string>,
     *     timezone: string,
     *     cookieNotice: array{
     *         enabled: bool,
     *         version: string,
     *         texts: array<string, string>,
     *     },
     *     theme: array{
     *         seeds: array{
     *             primary: ?string,
     *             secondary: ?string,
     *             tertiary: ?string,
     *         },
     *         fontPreset: ?string,
     *     },
     *     legal: array{
     *         templateNotice: bool,
     *         terms: bool,
     *     },
     *     account: array{
     *         headerLink: bool,
     *         registration: string,
     *     },
     *     blog: array{
     *         view: string,
     *         origin: ?string,
     *     },
     *     home: array{
     *         paths: array<string, string>,
     *         starter: bool,
     *     },
     *     insights: array{
     *         respectPrivacySignals: bool,
     *     },
     * }|null
     */
    public function __invoke(): ?array
    {
        $settings = $this->site->settings();

        return $settings instanceof \App\Core\Site\Domain\Settings ? [
            'defaultShareImage' => $settings->defaultShareImage,
            'siteName'          => $settings->siteName,
            'defaultLocale'     => $settings->defaultLocale,
            'locales'           => $settings->locales,
            'timezone'          => $settings->timezone,
            'cookieNotice'      => [
                'enabled' => $settings->cookieNoticeEnabled,
                'version' => \App\Core\Site\Domain\CookieNotice::version($settings->cookieNoticeTexts),
                'texts'   => $settings->cookieNoticeTexts,
            ],
            'theme' => [
                'seeds'      => ['primary' => $settings->themePrimary, 'secondary' => $settings->themeSecondary, 'tertiary' => $settings->themeTertiary],
                'fontPreset' => $settings->fontPreset,
            ],
            // whether the terms page exists (R-23-03), nothing else of the document
            'legal'   => ['templateNotice' => $settings->legalShowTemplateNotice, 'terms' => $settings->legalTerms],
            'account' => [
                'headerLink'   => $settings->accountHeaderLink,
                'registration' => $settings->registration,
            ],

            'blog'     => ['view' => $settings->blogView, 'origin' => $this->publicOrigin()],
            'home'     => $this->home($settings),
            'insights' => [
                'respectPrivacySignals' => $this->usage?->respectPrivacySignals() ?? true,
            ],
        ] : null;
    }

    /** The home of the site: its paths and whether it is still the seeded home, the one case in which the plain starter shows its presentation page. v4: the seeded Page owns the start address, published and never republished, in EVERY enabled language (a language that dropped out of the projection counts against it; a switched-off language is not asked). v3: no home is designated, judged from the designation itself. Only published state is read, so a saved draft changes nothing.
     * @return array{paths: array<string, string>, starter: bool} */
    public function home(\App\Core\Site\Domain\Settings $settings): array
    {
        $detail = $this->homes?->detail();
        $owners = null === $detail ? null : array_map(static fn (array $home): string => $home['owner'], $detail);
        $paths = $this->homePaths($settings, $owners);

        if (null === $detail || !$this->homes instanceof \App\Core\Content\Application\HomeAddresses) {
            return ['paths' => $paths, 'starter' => null === $settings->homePageId];
        }
        $enabled = $this->homes->enabled();
        $seeded = [] !== $enabled && !array_any($enabled, static fn (string $locale): bool => !isset($detail[$locale]) || 'page' !== $detail[$locale]['owner'] || \App\Core\Content\Application\BaseContentSeed::HOME !== $detail[$locale]['page'] || 1 !== $detail[$locale]['revision']);

        return ['paths' => $paths, 'starter' => $seeded];
    }

    /** Managed home paths; under v4 a missing home also selects the managed route, whose page read answers 404.
     * @param array<string, 'page'|'builtin'>|null $owners
     *
     * @return array<string, string> */
    private function homePaths(\App\Core\Site\Domain\Settings $settings, ?array $owners): array
    {
        if (null !== $owners && $this->homes instanceof \App\Core\Content\Application\HomeAddresses) {
            $paths = [];

            foreach ($this->homes->languages() as $locale) {
                if ('builtin' !== ($owners[$locale] ?? null)) {
                    $paths[$locale] = '/' . $locale;
                }
            }

            return $paths;
        }

        return $this->routes?->designatedHomePaths($settings->homePageId) ?? [];
    }

    /** Select only the configured public scheme, host and port; never disclose credentials or a base path. */
    private function publicOrigin(): ?string
    {
        $parts = parse_url($this->publicBaseUrl);

        if (false === filter_var($this->publicBaseUrl, \FILTER_VALIDATE_URL) || false === $parts || !isset($parts['scheme'], $parts['host']) || !\in_array(strtolower($parts['scheme']), ['http', 'https'], true) || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])) {
            return null;
        }

        return strtolower($parts['scheme']) . '://' . strtolower($parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
    }
}
