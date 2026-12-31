<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Site\Domain\Settings;

/** Content preferences only; operational settings and arbitrary Settings properties never come from a set. */
final readonly class DemoSetSettings
{
    private const array KEYS = [
        'contactConfirmation',
        'contactNotifyOperator',
        'legalTerms',
        'legalShowTemplateNotice',
        'accountHeaderLink',
        'fontPreset',
        'defaultShareImage',
        'cookieNoticeEnabled',
    ];

    /** @param array<string, bool|string|null> $values */
    private function __construct(private array $values)
    {
    }

    public static function read(string $name, string $manifest): ?self
    {
        // Object decoding preserves the distinction between an empty settings object and a JSON list.
        $data = json_decode($manifest, false, 32, \JSON_THROW_ON_ERROR);

        if (!$data instanceof \stdClass || !property_exists($data, 'settings')) {
            return null;
        }

        if (!$data->settings instanceof \stdClass) {
            throw self::invalid($name, 'settings', 'must be an object');
        }
        $values = [];

        foreach (get_object_vars($data->settings) as $key => $value) {
            if (!\in_array($key, self::KEYS, true)) {
                throw self::invalid($name, (string) $key, 'is not allowed');
            }

            if ('defaultShareImage' === $key) {
                if (null !== $value && (!\is_string($value) || 1 !== preg_match('/^[a-z0-9][a-z0-9_-]{0,99}\z/', $value))) {
                    throw self::invalid($name, $key, 'must be null or a declared media key');
                }
            } elseif ('fontPreset' === $key) {
                if (null !== $value && (!\is_string($value) || !\in_array($value, Settings::FONT_PRESETS, true))) {
                    throw self::invalid($name, $key, 'must be null, system or serif');
                }
            } elseif (!\is_bool($value)) {
                throw self::invalid($name, $key, 'must be a boolean');
            }
            $values[$key] = $value;
        }

        return new self($values);
    }

    public function apply(Settings $settings): void
    {
        if (\array_key_exists('defaultShareImage', $this->values)) {
            $settings->changeDefaultShareImage($this->shareImage());
        }
        $font = $this->values['fontPreset'] ?? null;
        $fontPreset = \array_key_exists('fontPreset', $this->values)
            ? (\is_string($font) ? $font : null)
            : $settings->fontPreset;
        $settings->changeIdentity(
            $settings->siteName,
            $settings->defaultLocale,
            $settings->locales,
            $settings->themePrimary,
            $settings->themeSecondary,
            $settings->themeTertiary,
            $fontPreset,
            $this->boolean('accountHeaderLink', $settings->accountHeaderLink),
        );
        $settings->changeCookieNotice(
            $this->boolean('cookieNoticeEnabled', $settings->cookieNoticeEnabled),
            $settings->cookieNoticeTexts,
        );
        $settings->changeContent(
            $this->boolean('legalTerms', $settings->legalTerms),
            $this->boolean('legalShowTemplateNotice', $settings->legalShowTemplateNotice),
            $settings->legalRetentionDays,
            $this->boolean('contactConfirmation', $settings->contactConfirmation),
            $this->boolean('contactNotifyOperator', $settings->contactNotifyOperator),
        );
    }

    public function shareImage(): ?string
    {
        $key = $this->values['defaultShareImage'] ?? null;

        return \is_string($key) ? $key : null;
    }

    private function boolean(string $key, bool $fallback): bool
    {
        $value = $this->values[$key] ?? null;

        return \is_bool($value) ? $value : $fallback;
    }

    private static function invalid(string $name, string $key, string $reason): \InvalidArgumentException
    {
        return new \InvalidArgumentException(\sprintf(
            'Set "%s": settings key "%s" %s. Allowed keys: %s. Nothing was changed.',
            $name,
            $key,
            $reason,
            implode(', ', self::KEYS),
        ));
    }
}
