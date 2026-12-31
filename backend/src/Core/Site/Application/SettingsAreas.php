<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Domain\Settings;

/**
 * The settings areas of the admin (R-32-22, R-33-20): every field has exactly one area and one dotted path in it. `of`
 * shows an area of the settings row, `check` turns a submitted area into the changed `Settings` properties. A member
 * that is no field of the area (another area's included) refuses the whole request (`invalid_request`); bad or missing
 * values refuse it with violations (`validation`, field = dotted path, code only, never the value). A field of rule
 * `boolOrKept` may be missing: such a request leaves the stored value alone, so a client that does not know it yet
 * cannot switch it off.
 */
final class SettingsAreas
{
    public const array AREAS = ['identity', 'security', 'content', 'website', 'design', 'legal', 'form-protection'];

    public const array LEGACY = ['website' => 'identity', 'design' => 'identity', 'legal' => 'content', 'form-protection' => 'security'];

    private const array GROUPS = [
        'website'         => ['siteName', 'locales', 'defaultLocale', 'defaultShareImage'],
        'design'          => ['theme'],
        'legal'           => ['legal', 'cookieNotice'],
        'form-protection' => ['antispam'],
    ];

    /** Dotted path in its area => [area, property of Settings, rule]. */
    private const array FIELDS = [
        'defaultShareImage'              => ['identity', 'defaultShareImage', 'shareImageOrKept'],
        'siteName'                       => ['identity', 'siteName', 'siteName'],
        'defaultLocale'                  => ['identity', 'defaultLocale', 'locale'],
        'locales'                        => ['identity', 'locales', 'locales'],
        'theme.seeds.primary'            => ['identity', 'themePrimary', 'seed'],
        'theme.seeds.secondary'          => ['identity', 'themeSecondary', 'seed'],
        'theme.seeds.tertiary'           => ['identity', 'themeTertiary', 'seed'],
        'theme.fontPreset'               => ['identity', 'fontPreset', 'fontPreset'],
        'accountHeaderLink'              => ['identity', 'accountHeaderLink', 'boolOrKept'],
        'registration'                   => ['identity', 'registration', 'registrationOrKept'],
        'rememberDays'                   => ['security', 'rememberDays', 'rememberDaysOrKept'],
        'usage.enabled'                  => ['security', 'usageEnabled', 'boolOrKept'],
        'usage.retentionDays'            => ['security', 'usageRetentionDays', 'daysOrKept'],
        'usage.respectPrivacySignals'    => ['security', 'usageRespectPrivacySignals', 'boolOrKept'],
        'antispam.challenge'             => ['security', 'antispamChallenge', 'challenge'],
        'antispam.spamWords'             => ['security', 'antispamSpamWords', 'spamWords'],
        'antispam.budgets.intakePerHour' => ['security', 'budgetIntakePerHour', 'budget'],
        'antispam.budgets.queueMax'      => ['security', 'budgetQueueMax', 'budget'],
        'antispam.budgets.mailsPerHour'  => ['security', 'budgetMailsPerHour', 'budget'],
        'contact.confirmation'           => ['content', 'contactConfirmation', 'bool'],
        'contact.notifyOperator'         => ['content', 'contactNotifyOperator', 'bool'],
        'comments.defaultOpen'           => ['content', 'commentsDefaultOpen', 'boolOrKept'],
        'comments.customersOnly'         => ['content', 'commentsCustomersOnly', 'boolOrKept'],
        'comments.notifyOperator'        => ['content', 'commentsNotifyOperator', 'boolOrKept'],
        'blog.view'                      => ['content', 'blogView', 'blogViewOrKept'],
        'legal.terms'                    => ['content', 'legalTerms', 'bool'],
        'legal.showTemplateNotice'       => ['content', 'legalShowTemplateNotice', 'bool'],
        'legal.retentionDays'            => ['content', 'legalRetentionDays', 'days'],
        'cookieNotice.enabled'           => ['content', 'cookieNoticeEnabled', 'boolOrKept'],
        'cookieNotice.texts'             => ['content', 'cookieNoticeTexts', 'noticeTextsOrKept'],
    ];

    /** @return array<string, mixed> the area as nested members */
    public static function of(string $area, Settings $settings, bool $customers = false): array
    {
        $record = [];
        $values = get_object_vars($settings);

        foreach (self::paths($area, $customers) as $path => $property) {
            $node = &$record;

            foreach (explode('.', $path) as $segment) {
                $node = &$node[$segment];
            }
            $node = $values[$property];
            unset($node);
        }

        return $record;
    }

    /**
     * @param array<array-key, mixed> $payload the submitted area
     *
     * @return array<string, mixed> the checked values by Settings property
     *
     * @throws Rejected invalid_request for a member outside the area, validation with the violations
     */
    public static function check(string $area, array $payload, bool $customers = false, ?Settings $current = null): array
    {
        $paths = self::paths($area, $customers);
        $violations = [];
        $broken = self::branches($payload, '', array_keys($paths), $violations);
        $values = [];

        foreach ($paths as $path => $property) {
            $rule = self::FIELDS[$path][2];
            $member = self::find($payload, $path);

            $keepMissing = $current instanceof Settings || str_ends_with($rule, 'OrKept');
            $readMember = !self::under($path, $broken) && ($member[0] || !$keepMissing);

            if ($readMember) {
                $values[$property] = self::value($path, $rule, $member, $violations);
            }
        }

        // Complete the domain operation from the locked row, never from a stale client snapshot.
        if ($current instanceof Settings) {
            foreach (self::paths(self::LEGACY[$area] ?? $area, $customers) as $path => $property) {
                if (!str_ends_with(self::FIELDS[$path][2], 'OrKept') && !\array_key_exists($property, $values)) {
                    $values[$property] = get_object_vars($current)[$property];
                }
            }
        }

        if (\is_array($values['locales'] ?? null) && \is_string($values['defaultLocale'] ?? null)
            && !\in_array($values['defaultLocale'], $values['locales'], true)) {
            $violations[] = ['field' => 'locales', 'code' => 'invalid'];
        }

        return [] === $violations ? $values : throw new Rejected(Rejection::Validation, violations: $violations);
    }

    /** @return array<string, string> dotted path => Settings property of the area */
    private static function paths(string $area, bool $customers): array
    {
        $paths = array_filter(self::FIELDS, static fn (array $field, string $path): bool => isset(self::GROUPS[$area])
            ? \in_array(explode('.', $path)[0], self::GROUPS[$area], true)
            : $field[0] === $area && ($customers || 'registration' !== $field[1]), ARRAY_FILTER_USE_BOTH);

        return [] === $paths ? throw new \InvalidArgumentException('Unknown settings area.') : array_map(static fn (array $field): string => $field[1], $paths);
    }

    /**
     * Checks the nesting: a member that is neither a field nor on the way to one is refused; a group that is no object
     * gets one `invalid` violation and its fields are not checked again.
     *
     * @param array<array-key, mixed>                  $node
     * @param list<string>                             $paths
     * @param list<array{field: string, code: string}> $violations
     *
     * @return list<string> the groups that are no object
     */
    private static function branches(array $node, string $prefix, array $paths, array &$violations): array
    {
        $broken = [];

        foreach ($node as $key => $value) {
            $path = $prefix . $key;

            // A member name with a dot would pose as a nested path (`{"theme": {"seeds.primary": …}}`).
            if (str_contains((string) $key, '.')) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            if (\in_array($path, $paths, true)) {
                continue;
            }

            if ([] === array_filter($paths, static fn (string $known): bool => str_starts_with($known, $path . '.'))) {
                throw new Rejected(Rejection::InvalidRequest);
            }

            if (!\is_array($value) || ([] !== $value && array_is_list($value))) {
                $violations[] = ['field' => $path, 'code' => 'invalid'];
                $broken[] = $path;

                continue;
            }
            $broken = [...$broken, ...self::branches($value, $path . '.', $paths, $violations)];
        }

        return $broken;
    }

    /** @param list<string> $broken */
    private static function under(string $path, array $broken): bool
    {
        return [] !== array_filter($broken, static fn (string $group): bool => str_starts_with($path, $group . '.'));
    }

    /**
     * @param array<array-key, mixed> $payload
     *
     * @return array{0: bool, 1: mixed} whether the member is present, and its value
     */
    private static function find(array $payload, string $path): array
    {
        $node = $payload;

        foreach (explode('.', $path) as $segment) {
            if (!\is_array($node) || !\array_key_exists($segment, $node)) {
                return [false, null];
            }
            $node = $node[$segment];
        }

        return [true, $node];
    }

    /**
     * @param array{0: bool, 1: mixed}                 $member
     * @param list<array{field: string, code: string}> $violations
     */
    private static function value(string $path, string $rule, array $member, array &$violations): mixed
    {
        [$present, $value] = $member;
        $code = match (true) {
            !$present && !\in_array($rule, ['seed', 'fontPreset'], true) => 'required',
            'shareImageOrKept' === $rule                                 => null === $value || (\is_string($value) && 1 === preg_match('/^[a-z0-9][a-z0-9_-]{0,99}\z/', $value)) ? null : 'invalid',
            'siteName' === $rule                                         => self::text($value, Settings::SITE_NAME_MAX_LENGTH),
            'noticeTextsOrKept' === $rule                                => \App\Core\Site\Domain\CookieNotice::textsProblem($value),
            'locale' === $rule                                           => \in_array($value, Settings::LOCALES, true) ? null : 'invalid',
            'locales' === $rule                                          => self::locales($value),
            'seed' === $rule                                             => null === $value || (\is_string($value) && 1 === preg_match('/^#[0-9a-fA-F]{6}\z/', $value)) ? null : 'invalid',
            'fontPreset' === $rule                                       => null === $value || \in_array($value, Settings::FONT_PRESETS, true) ? null : 'invalid',
            'challenge' === $rule                                        => \in_array($value, Settings::CHALLENGES, true) ? null : 'invalid',
            'registrationOrKept' === $rule                               => \in_array($value, ['open', 'invitation', 'off'], true) ? null : 'invalid',
            'blogViewOrKept' === $rule                                   => \in_array($value, Settings::BLOG_VIEWS, true) ? null : 'invalid',
            'spamWords' === $rule                                        => self::spamWords($path, $value, $violations),
            'budget' === $rule                                           => \is_int($value) && $value >= 1 && $value <= Settings::BUDGET_MAX ? null : 'invalid',
            'rememberDaysOrKept' === $rule                               => \is_int($value) && $value >= 1 && $value <= 365 ? null : 'invalid',
            'days' === $rule, 'daysOrKept' === $rule                     => self::validDays($value) ? null : 'invalid',
            default                                                      => \is_bool($value) ? null : 'invalid',
        };

        if (null !== $code) {
            $violations[] = ['field' => $path, 'code' => $code];

            return null;
        }

        return match ($rule) {
            'siteName'  => trim((string) $value),
            'locales'   => array_values(array_unique((array) $value)),
            'seed'      => \is_string($value) ? strtolower($value) : null,
            'spamWords' => array_map(static fn (mixed $word): string => \is_string($word) ? trim($word) : '', (array) $value),
            default     => $value,
        };
    }

    private static function text(mixed $value, int $max): ?string
    {
        return match (true) {
            !\is_string($value)                           => 'invalid',
            '' === trim($value)                           => 'required',
            1 === preg_match('/[\p{Cc}\p{Cf}]/u', $value) => 'invalid',
            mb_strlen(trim($value)) > $max                => 'too_long',
            default                                       => null,
        };
    }

    private static function validDays(mixed $value): bool
    {
        return \is_int($value) && $value >= 1 && $value <= Settings::RETENTION_DAYS_MAX;
    }

    private static function locales(mixed $value): ?string
    {
        return match (true) {
            !\is_array($value) || !array_is_list($value)                                                                 => 'invalid',
            [] === $value                                                                                                => 'required',
            [] !== array_filter($value, static fn (mixed $locale): bool => !\in_array($locale, Settings::LOCALES, true)) => 'invalid',
            default                                                                                                      => null,
        };
    }

    /** @param list<array{field: string, code: string}> $violations */
    private static function spamWords(string $path, mixed $words, array &$violations): ?string
    {
        if (!\is_array($words) || !array_is_list($words)) {
            return 'invalid';
        }

        if (\count($words) > Settings::SPAM_WORDS_MAX) {
            return 'too_long';
        }
        $seen = [];

        foreach ($words as $index => $word) {
            $code = self::text($word, Settings::SPAM_WORD_MAX_LENGTH);
            $folded = \is_string($word) ? mb_strtolower(trim($word)) : '';

            if (null === $code && \in_array($folded, $seen, true)) {
                $code = 'invalid';
            }
            $seen[] = $folded;

            if (null !== $code) {
                $violations[] = ['field' => $path . '.' . $index, 'code' => $code];
            }
        }

        return null;
    }
}
