<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * Site settings (single row, R-23-01 subset): public identity, locales, theme seeds, legal switches, the contact
 * switches (R-95-19: confirmation off by default), the anti-spam settings with the global budgets (R-95-18: the
 * defaults 50 / 250 / 25 live here and in the seeder, never in the code that applies them) and the account entry of the
 * website header (R-91-05: on by default).
 *
 * The model is closed (ARCH-03): every property reads publicly but is written only here. The constructor and the change
 * operations per area (identity and theme, content switches, security, contact budgets, mail budget) check the same
 * rules before they assign, so an invalid value cannot be introduced by any writer. An operation touches only the
 * properties of its area, which keeps the saves of separate areas apart.
 */
class Settings
{
    public const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public const array CHALLENGES = ['off', 'contact', 'all'];

    /** The typefaces the admin offers besides the font of the token file (null), R-32-22. */
    public const array FONT_PRESETS = ['system', 'serif'];

    public const array BLOG_VIEWS = ['list', 'grid'];

    public const int SITE_NAME_MAX_LENGTH = 100;

    public const int SPAM_WORD_MAX_LENGTH = 100;

    public const int SPAM_WORDS_MAX = 200;

    /** Upper bounds keep a typing error from switching a budget or the retention off in practice; they are no defaults. */
    public const int BUDGET_MAX = 1_000_000;

    public const int RETENTION_DAYS_MAX = 3650;

    public private(set) int $id = 1;

    public private(set) string $siteName;

    public private(set) string $defaultLocale;

    /** @var list<string> */
    public private(set) array $locales;

    public private(set) string $timezone;

    public private(set) ?string $themePrimary = null;

    public private(set) ?string $themeSecondary = null;

    public private(set) ?string $themeTertiary = null;

    public private(set) ?string $fontPreset = null;

    public private(set) ?string $defaultShareImage = null;

    public private(set) bool $legalTerms = false;

    public private(set) bool $legalShowTemplateNotice = true;

    public private(set) int $legalRetentionDays = 30;

    public private(set) bool $contactConfirmation = false;

    public private(set) bool $contactNotifyOperator = true;

    public private(set) int $contactRetentionDays = 365;

    public private(set) int $rememberDays = 14;

    public private(set) ?bool $usageEnabled = null;

    public private(set) ?int $usageRetentionDays = null;

    public private(set) ?bool $usageRespectPrivacySignals = null;

    public private(set) string $registration = 'invitation';

    public private(set) string $antispamChallenge = 'off';

    /** @var list<string> */
    public private(set) array $antispamSpamWords = [];

    public private(set) int $budgetIntakePerHour = 50;

    public private(set) int $budgetQueueMax = 250;

    public private(set) int $budgetMailsPerHour = 25;

    public private(set) bool $accountHeaderLink = true;

    public private(set) string $blogView = 'grid';

    public private(set) bool $cookieNoticeEnabled = false;

    /** @var array<string, string> */
    public private(set) array $cookieNoticeTexts = [];

    /** Stored edit counter; retained for schema compatibility. Public consent uses CookieNotice::version(). */
    public private(set) int $cookieNoticeVersion = 1;

    public private(set) bool $commentsDefaultOpen = true;

    public private(set) bool $commentsCustomersOnly = false;

    public private(set) bool $commentsNotifyOperator = true;

    /** The Page that the start address of every language shows instead of the starter start page; null = the starter page. */
    public private(set) ?string $homePageId = null;

    // Insert placeholders for the retained v3 columns. No application operation uses or updates these fields.
    protected bool $legacyContactConfirmation = false;
    protected bool $legacyContactNotifyOperator = true;
    protected int $legacyContactRetentionDays = 365;
    protected bool $legacyAccountHeaderLink = true;
    protected bool $legacyCommentsDefaultOpen = true;
    protected bool $legacyCommentsCustomersOnly = false;
    protected bool $legacyCommentsNotifyOperator = true;
    protected string $legacyBlogView = 'grid';
    protected string $legacyRegistration = 'invitation';
    protected ?int $legacyUsageRetentionDays = null;
    protected ?bool $legacyUsageRespectPrivacySignals = null;

    /**
     * @param list<string> $locales
     * @param list<string> $antispamSpamWords
     */
    public function __construct(
        string $siteName,
        string $defaultLocale,
        array $locales,
        string $timezone,
        ?string $themePrimary = null,
        ?string $themeSecondary = null,
        ?string $themeTertiary = null,
        ?string $fontPreset = null,
        bool $legalTerms = false,
        bool $legalShowTemplateNotice = true,
        int $legalRetentionDays = 30,
        bool $contactConfirmation = false,
        bool $contactNotifyOperator = true,
        int $contactRetentionDays = 365,
        string $antispamChallenge = 'off',
        array $antispamSpamWords = [],
        int $budgetIntakePerHour = 50,
        int $budgetQueueMax = 250,
        int $budgetMailsPerHour = 25,
        bool $accountHeaderLink = true,
        string $blogView = 'grid',
    ) {
        if (!in_array($timezone, \DateTimeZone::listIdentifiers(), true)) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
        $this->timezone = $timezone;
        $this->changeIdentity($siteName, $defaultLocale, $locales, $themePrimary, $themeSecondary, $themeTertiary, $fontPreset, $accountHeaderLink);
        $this->changeContent($legalTerms, $legalShowTemplateNotice, $legalRetentionDays, $contactConfirmation, $contactNotifyOperator, $blogView);
        $this->changeSecurity($antispamChallenge, $antispamSpamWords);
        $this->changeContactBudgets($budgetIntakePerHour, $budgetQueueMax);
        $this->changeMailBudget($budgetMailsPerHour);

        $this->days($contactRetentionDays);
        $this->contactRetentionDays = $contactRetentionDays;
    }

    /** @param array<string,array<string,mixed>> $modules */
    public function loadPreferences(array $modules): void
    {
        $this->contactConfirmation = $modules['contact']['confirmation'];
        $this->contactNotifyOperator = $modules['contact']['notifyOperator'];
        $this->contactRetentionDays = $modules['contact']['retentionDays'];
        $this->changeComments($modules['comments']['defaultOpen'], $modules['comments']['customersOnly'], $modules['comments']['notifyOperator']);
        $this->blogView = $modules['blog']['view'];
        $this->changeRegistration($modules['customers']['registration']);
        $this->accountHeaderLink = $modules['customers']['accountHeaderLink'];
        $this->changeUsagePreferences(...$modules['statistics']);
    }

    /** @return array<string,array<string,mixed>> */
    public function preferences(): array
    {
        return [
            'contact'    => ['confirmation' => $this->contactConfirmation, 'notifyOperator' => $this->contactNotifyOperator, 'retentionDays' => $this->contactRetentionDays],
            'comments'   => ['defaultOpen' => $this->commentsDefaultOpen, 'customersOnly' => $this->commentsCustomersOnly, 'notifyOperator' => $this->commentsNotifyOperator],
            'blog'       => ['view' => $this->blogView],
            'customers'  => ['registration' => $this->registration, 'accountHeaderLink' => $this->accountHeaderLink],
            'statistics' => array_filter(['retentionDays' => $this->usageRetentionDays, 'respectPrivacySignals' => $this->usageRespectPrivacySignals], static fn (mixed $v): bool => null !== $v),
        ];
    }

    public function changeDefaultShareImage(?string $key): void
    {
        if (null !== $key && 1 !== preg_match('/^[a-z0-9][a-z0-9_-]{0,99}\z/', $key)) {
            throw new \InvalidArgumentException('Invalid default share image key.');
        }
        $this->defaultShareImage = $key;
    }

    /** @param array<string, string> $texts */
    public function changeCookieNotice(bool $enabled, array $texts): void
    {
        if (null !== CookieNotice::textsProblem($texts)) {
            throw new \InvalidArgumentException('Invalid cookie notice text.');
        }
        $texts = array_filter(array_map(trim(...), $texts), static fn (string $text): bool => '' !== $text);
        ksort($texts);

        if ($texts !== $this->cookieNoticeTexts) {
            ++$this->cookieNoticeVersion;
        }
        $this->cookieNoticeEnabled = $enabled;
        $this->cookieNoticeTexts = $texts;
    }

    public function changeRegistration(string $registration): void
    {
        if (!\in_array($registration, ['open', 'invitation', 'off'], true)) {
            throw new \InvalidArgumentException('Unknown customer registration mode.');
        }
        $this->registration = $registration;
    }

    public function changeRememberDays(int $days): void
    {
        if ($days < 1 || $days > 365) {
            throw new \InvalidArgumentException('Remembered-device duration is outside its limits.');
        }
        $this->rememberDays = $days;
    }

    /** Counting switches change no counters. Only scheduled compaction applies the retention (R-34-40). */
    public function changeUsage(bool $enabled, int $retentionDays, bool $respectPrivacySignals): void
    {
        $this->days($retentionDays);
        $this->usageEnabled = $enabled;
        $this->usageRetentionDays = $retentionDays;
        $this->usageRespectPrivacySignals = $respectPrivacySignals;
    }

    /** Subordinate preferences never overwrite the installation's legacy activation input. */
    public function changeUsagePreferences(int $retentionDays, bool $respectPrivacySignals): void
    {
        $this->days($retentionDays);
        $this->usageRetentionDays = $retentionDays;
        $this->usageRespectPrivacySignals = $respectPrivacySignals;
    }

    /**
     * Identity and theme: name, languages, theme seeds, typeface and the account entry of the website header.
     *
     * @param list<string> $locales
     */
    public function changeIdentity(string $siteName, string $defaultLocale, array $locales, ?string $themePrimary, ?string $themeSecondary, ?string $themeTertiary, ?string $fontPreset, bool $accountHeaderLink): void
    {
        $locales = array_values(array_unique($locales));

        $siteName = trim($siteName);

        if (!$this->text($siteName, self::SITE_NAME_MAX_LENGTH) || mb_strlen(ComposedText::of($siteName)) > self::SITE_NAME_MAX_LENGTH
            || !in_array($defaultLocale, $locales, true) || [] !== array_diff($locales, self::LOCALES)
            || (null !== $fontPreset && !in_array($fontPreset, self::FONT_PRESETS, true))
        ) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }

        foreach ([$themePrimary, $themeSecondary, $themeTertiary] as $seed) {
            if (null !== $seed && 1 !== preg_match('/^#[0-9a-f]{6}\z/i', $seed)) {
                throw new \InvalidArgumentException('A theme seed must be a #rrggbb color.');
            }
        }
        $this->siteName = ComposedText::of($siteName);
        $this->defaultLocale = $defaultLocale;
        $this->locales = $locales;
        $this->themePrimary = $themePrimary;
        $this->themeSecondary = $themeSecondary;
        $this->themeTertiary = $themeTertiary;
        $this->fontPreset = $fontPreset;
        $this->accountHeaderLink = $accountHeaderLink;
    }

    /**
     * Only the languages (`app:settings:sync-locales`, #1094): every other property of the identity stays as it is.
     *
     * @param list<string> $locales
     */
    public function changeLocales(string $defaultLocale, array $locales): void
    {
        $locales = array_values(array_unique($locales));

        if ([] === $locales || !in_array($defaultLocale, $locales, true) || [] !== array_diff($locales, self::LOCALES)) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
        $this->defaultLocale = $defaultLocale;
        $this->locales = $locales;
    }

    /**
     * Only the three theme seeds (`app:settings:reset-starter-theme`, #1143): a seed that is passed as null falls back to the
     * design tokens. Every other property stays as it is.
     */
    public function changeThemeSeeds(?string $primary, ?string $secondary, ?string $tertiary): void
    {
        $this->themePrimary = $primary;
        $this->themeSecondary = $secondary;
        $this->themeTertiary = $tertiary;
    }

    public function changeHome(?string $pageId): void
    {
        if (null !== $pageId && 1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $pageId)) {
            throw new \InvalidArgumentException('Invalid home page.');
        }
        $this->homePageId = $pageId;
    }

    /** Content switches: the terms document, the template notice, the legal retention and the contact switches. */
    public function changeContent(bool $legalTerms, bool $legalShowTemplateNotice, int $legalRetentionDays, bool $contactConfirmation, bool $contactNotifyOperator, ?string $blogView = null): void
    {
        $this->days($legalRetentionDays);
        $blogView ??= $this->blogView;

        if (!in_array($blogView, self::BLOG_VIEWS, true)) {
            throw new \InvalidArgumentException('Invalid blog view.');
        }
        $this->legalTerms = $legalTerms;
        $this->legalShowTemplateNotice = $legalShowTemplateNotice;
        $this->legalRetentionDays = $legalRetentionDays;
        $this->contactConfirmation = $contactConfirmation;
        $this->contactNotifyOperator = $contactNotifyOperator;
        $this->blogView = $blogView;
    }

    /** Defaults affect new posts only; existing post choices and comments are retained. */
    public function changeComments(
        bool $commentsDefaultOpen,
        bool $commentsCustomersOnly,
        bool $commentsNotifyOperator,
    ): void {
        $this->commentsDefaultOpen = $commentsDefaultOpen;
        $this->commentsCustomersOnly = $commentsCustomersOnly;
        $this->commentsNotifyOperator = $commentsNotifyOperator;
    }

    /**
     * Security: the challenge mode and the spam words.
     *
     * @param list<string> $antispamSpamWords
     */
    public function changeSecurity(string $antispamChallenge, array $antispamSpamWords): void
    {
        $words = [];

        foreach ($antispamSpamWords as $word) {
            $word = trim($word);

            if (!$this->text($word, self::SPAM_WORD_MAX_LENGTH)) {
                throw new \InvalidArgumentException('A spam word must be 1 to 100 characters long, without control characters.');
            }
            $words[mb_strtolower($word)] ??= $word;
        }

        if (!in_array($antispamChallenge, self::CHALLENGES, true) || count($words) > self::SPAM_WORDS_MAX) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
        $words = array_values($words);
        $this->antispamChallenge = $antispamChallenge;
        $this->antispamSpamWords = $words;
    }

    /** Contact and abuse budgets: submissions per hour and the queue threshold. */
    public function changeContactBudgets(int $budgetIntakePerHour, int $budgetQueueMax): void
    {
        if (!$this->budget($budgetIntakePerHour) || !$this->budget($budgetQueueMax)) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
        $this->budgetIntakePerHour = $budgetIntakePerHour;
        $this->budgetQueueMax = $budgetQueueMax;
    }

    /** Mail budget: mails sent per hour. */
    public function changeMailBudget(int $budgetMailsPerHour): void
    {
        if (!$this->budget($budgetMailsPerHour)) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
        $this->budgetMailsPerHour = $budgetMailsPerHour;
    }

    private function budget(int $value): bool
    {
        return $value >= 1 && $value <= self::BUDGET_MAX;
    }

    private function days(int $value): void
    {
        if ($value < 1 || $value > self::RETENTION_DAYS_MAX) {
            throw new \InvalidArgumentException('Invalid site settings.');
        }
    }

    /** A trimmed, non-empty text of at most `$max` characters without control or format characters. */
    private function text(string $value, int $max): bool
    {
        return '' !== $value && mb_strlen($value) <= $max && 1 !== preg_match('/[\p{Cc}\p{Cf}]/u', $value);
    }
}
