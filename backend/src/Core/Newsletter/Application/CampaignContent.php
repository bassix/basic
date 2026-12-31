<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\ComposedText;

/**
 * The checks of campaign text (R-30-31): the name and per language the subject, preheader and Markdown body. The subject
 * and the preheader are one line of text without any control character, so a CR or LF can
 * never reach a header (header injection). Unknown subject/body placeholders are literal text. Markdown itself is made
 * safe by the `mail` renderer when it is rendered, never by trusting this check.
 */
final class CampaignContent
{
    public const int NAME_MAX = 120;

    public const int LINE_MAX = 200;

    public const int BODY_MAX = 100000;

    /** Existing body link placeholders; name substitution is handled separately as plain text. */
    public const array PLACEHOLDERS = ['unsubscribeUrl', 'preferencesUrl'];

    /**
     * @param array<array-key, mixed> $input   `{name, content: {<locale>: {subject, preheader, body}}}`
     * @param list<string>            $locales the languages of the site
     *
     * @return array{name: string, content: array<string, array{subject: string, preheader: string, body: string}>}
     *
     * @throws Rejected 422 with the violations
     */
    public static function normalise(array $input, array $locales): array
    {
        $violations = [];

        if ([] !== array_diff(array_keys($input), ['name', 'content', 'version'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $name = $input['name'] ?? null;

        if (!\is_string($name) || '' === trim($name)) {
            $violations[] = ['field' => 'name', 'code' => 'required'];
            $name = '';
        } elseif (!ComposedText::fits($name, self::NAME_MAX) || self::hasControl($name)) {
            $violations[] = ['field' => 'name', 'code' => 'invalid'];
        }
        $versions = $input['content'] ?? [];
        $content = [];

        if (!\is_array($versions)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        foreach ($versions as $locale => $version) {
            if (!\is_string($locale) || !\in_array($locale, $locales, true) || !\is_array($version) || [] !== array_diff(array_keys($version), ['subject', 'preheader', 'body'])) {
                throw new Rejected(Rejection::InvalidRequest);
            }
            $entry = ['subject' => $version['subject'] ?? '', 'preheader' => $version['preheader'] ?? '', 'body' => $version['body'] ?? ''];

            foreach ($entry as $field => $value) {
                if (!\is_string($value)) {
                    throw new Rejected(Rejection::InvalidRequest);
                }
                $code = self::violation($field, $value);

                if (null !== $code) {
                    $violations[] = ['field' => 'content.' . $locale . '.' . $field, 'code' => $code];
                }
            }

            if ('' !== trim($entry['subject'] . $entry['preheader'] . $entry['body'])) {
                $content[$locale] = ['subject' => trim($entry['subject']), 'preheader' => trim($entry['preheader']), 'body' => $entry['body']];
            }
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        return ['name' => trim($name), 'content' => $content];
    }

    /**
     * Scheduling needs the default language and every other version to be complete.
     *
     * @param array<string, array{subject: string, preheader: string, body: string}> $content
     *
     * @throws Rejected 422 `incomplete`
     */
    public static function assertSendable(array $content, string $defaultLocale): void
    {
        $violations = [];

        if (!isset($content[$defaultLocale])) {
            $violations[] = ['field' => 'content.' . $defaultLocale, 'code' => 'required'];
        }

        foreach ($content as $locale => $version) {
            foreach (['subject', 'body'] as $field) {
                if ('' === trim($version[$field])) {
                    $violations[] = ['field' => 'content.' . $locale . '.' . $field, 'code' => 'required'];
                }
            }
        }

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }
    }

    private static function violation(string $field, string $value): ?string
    {
        if (!mb_check_encoding($value, 'UTF-8')) {
            return 'invalid';
        }

        if ('body' === $field) {
            if (\strlen($value) > self::BODY_MAX) {
                return 'too_long';
            }

            if (1 === preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $value)) {
                return 'invalid';
            }

            return null;
        }

        if (mb_strlen($value) > self::LINE_MAX) {
            return 'too_long';
        }

        if (self::hasControl($value)) {
            return 'invalid';
        }

        return 'preheader' === $field && (str_contains($value, '{{') || str_contains($value, '}}')) ? 'placeholder' : null;
    }

    private static function hasControl(string $value): bool
    {
        return 1 === preg_match('/[\x00-\x1F\x7F\x{2028}\x{2029}]/u', $value);
    }
}
