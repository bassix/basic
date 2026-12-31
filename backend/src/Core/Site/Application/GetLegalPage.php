<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\LegalMarkdown;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\UsagePolicy;
use App\Core\Shared\Application\UsagePrivacyText;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\PrivacySection;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;

/**
 * Renders a legal page (R-23-02): placeholders, then CommonMark with tables, then the sanitizer allowlist, then the
 * masked contact spans. The first `# ` heading becomes `title` and is removed from `bodyHtml`, the page template
 * shows the title itself. A locale that is not one of the seven, or a page that does not exist in the locale, is
 * served from `en`; `locale` names the language actually served. The `terms` page is served only while `legal.terms`
 * is on (R-23-03). Per locale a published runtime revision wins over the file template (`LegalContent`, SR-07); the
 * fallback is: requested locale (revision, then file), and only then `en` (revision, then file).
 */
final readonly class GetLegalPage
{
    /** The slug that exists only while `legal.terms` is on; while it is off the page is as unknown as any other slug. */
    public const string TERMS = 'terms';
    private const string FALLBACK = 'en';

    public function __construct(
        private LegalContent $content,
        private Placeholders $placeholders,
        private LegalMarkdown $markdown,
        private SiteRepository $site,
        private PrivacySectionVisibility $visibility,
        private GetPublicOperator $operator,
        private SiteLanguages $languages = new SiteLanguages(),
        private ?UsagePolicy $usage = null,
        private ?UsagePrivacyText $privacy = null,
    ) {
    }

    /**
     * @param Operator|null $draft an unsaved operator whose public view fills the placeholders (the admin preview)
     *
     * @return array{slug: string, locale: string, title: string, bodyHtml: string, updatedAt: string}|null
     */
    public function __invoke(string $locale, string $slug, ?Operator $draft = null): ?array
    {
        if (self::TERMS === $slug && true !== $this->site->settings()?->legalTerms) {
            return null;
        }

        $locale = \in_array($locale, Settings::LOCALES, true) ? $locale : self::FALLBACK;

        // The public page offers only the site languages (#1022); the admin preview (a draft) may use any.
        if (!$draft instanceof Operator && !$this->languages->allows($locale)) {
            return null;
        }
        $source = $this->content->find($locale, $slug);

        if (null === $source && self::FALLBACK !== $locale && ($draft instanceof Operator || $this->languages->allows(self::FALLBACK))) {
            $locale = self::FALLBACK;
            $source = $this->content->find($locale, $slug);
        }

        if (null === $source) {
            return null;
        }
        $markdown = $source['markdown'];
        $usage = $this->usage;
        $starterPrivacy = 'privacy' === $slug && $source['template'];

        if ($starterPrivacy && $usage instanceof UsagePolicy) {
            // Usage changes several passages and the retention table only in shipped templates.
            $id = ModuleRegistry::STATISTICS;

            if (Disclosure::Usage === (ModuleRegistry::all()[$id]->privacy ?? null) && $this->visibility->usageVisible($id, $usage)) {
                $markdown = $this->privacy?->apply($markdown, $locale, $usage->retentionDays(), $usage->respectPrivacySignals()) ?? $markdown;
            }
        }

        $page = $this->render(
            $locale,
            $slug,
            $markdown,
            $source['updatedAt'],
            $draft,
            $source['template'],
        );
        // Only the editor is told.
        unset($page['damagedComment']);

        return $page;
    }

    /**
     * The rendering pipeline for one Markdown source, the same for the public page and the draft preview of the admin
     * (SR-07): placeholders, CommonMark, sanitizer, contact masking. Null while operator or site data are not set up.
     * `damagedComment` says that the comments of the text or of a section behind it are visible ({@see LegalMarkdown}).
     *
     * @return array{slug: string, locale: string, title: string, bodyHtml: string, updatedAt: string, damagedComment: bool}|null
     */
    public function render(
        string $locale,
        string $slug,
        string $markdown,
        \DateTimeImmutable $updatedAt,
        ?Operator $draft = null,
        bool $template = true,
    ): ?array {
        $main = $this->part($markdown, fn (string $text): string => $this->withoutWhatIsOff($text, $template), $locale, $draft);

        if (null === $main) {
            return null;
        }
        ['html' => $html, 'damagedComment' => $hasDamage] = $main;
        $title = $slug;

        if (1 === preg_match('#<h1>(.*?)</h1>\s*#s', $html, $heading)) {
            $title = html_entity_decode(strip_tags(ContactSpans::neutralize($heading[1])), \ENT_QUOTES|\ENT_HTML5);
            $html = str_replace($heading[0], '', $html);
        }

        if ('privacy' === $slug) {
            foreach ($this->visibility->projectSections($locale) as $block) {
                $section = $this->part($block, null, $locale, $draft);

                if (null === $section) {
                    return null;
                }
                $html .= "\n" . $section['html'];
                $hasDamage = $hasDamage || $section['damagedComment'];
            }
        }
        // The title is the one h1 of the page, whatever the source holds: any further h1 becomes an h2 (the write check is early feedback, this is the guarantee)
        $html = preg_replace(['#<h1(?=[\s>])#', '#</h1>#'], ['<h2', '</h2>'], $html) ?? $html;

        return [
            'slug'           => $slug,
            'locale'         => $locale,
            'title'          => $title,
            'bodyHtml'       => LegalContactRows::merge(ContactSpans::render($html), $this->operator->mobileUsesWhatsapp($draft)),
            'updatedAt'      => $updatedAt->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z'),
            'damagedComment' => $hasDamage,
        ];
    }

    /**
     * One text from its source to its HTML. Whether a comment in it is damaged is asked of the source: a marker without its
     * end finds the end of another section, and what stands between them would go too. So from a damaged text nothing is
     * taken out (#3091), nor from one that would only be damaged without what is off.
     *
     * @param (\Closure(string): string)|null $filter
     *
     * @return array{html: string, damagedComment: bool}|null null while operator or site data are not set up
     */
    private function part(string $source, ?\Closure $filter, string $locale, ?Operator $draft): ?array
    {
        $filtered = $filter instanceof \Closure ? $filter($source) : $source;
        $isDamaged = $this->markdown->isDamaged($source) || $this->markdown->isDamaged($filtered);
        $resolved = $this->placeholders->resolve($isDamaged ? $source : $filtered, $locale, $this->content->labels($locale), $draft);

        return null === $resolved ? null : $this->markdown->render($resolved, $isDamaged);
    }

    /** Only for {@see part}, which uses the result only when no comment is damaged. */
    private function withoutWhatIsOff(string $markdown, bool $template): string
    {
        if ($template) {
            // Standalone conditional markers keep the Markdown source valid without splitting the rendered table.
            $markdown = str_replace(
                ["\n\n<!-- cookie-notice -->\n", "\n<!-- /cookie-notice -->\n\n"],
                ["\n<!-- cookie-notice -->", "<!-- /cookie-notice -->\n"],
                $markdown,
            );
            $markdown = preg_replace_callback(
                '/<!-- cookie-notice -->(.*?)<!-- \/cookie-notice -->\n?/s',
                fn (array $match): string => true === $this->site->settings()?->cookieNoticeEnabled ? $match[1] . "\n" : '',
                $markdown,
            ) ?? $markdown;
        }

        // Hidden sections do not require their placeholders to be filled.
        $visible = [];

        foreach (ModuleRegistry::all() as $id => $module) {
            $section = $module->privacySection;

            if (Disclosure::Section === $module->privacy && null !== $section && str_contains($markdown, $section->start())) {
                // Two modules can share a section: it stays while one of them is on or keeps data.
                $visible[$section->id] = ($visible[$section->id] ?? false) || $this->visibility->visible($id);
            }
        }

        return PrivacySection::apply($markdown, $visible);
    }
}
