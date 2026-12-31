<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Clock;
use App\Core\Site\Domain\Operator;
use Psr\Log\LoggerInterface;

/**
 * Resolves `{{key}}` in a Markdown template (R-95-06). Known namespaces: `operator.public.*` (paths into the output of
 * `GetPublicOperator`, never the `Operator` entity), `site.*` (output of `GetSite`) and `date.year`. Every other key,
 * including each other `operator.*` key, yields an empty string and one warning per render with the key name only.
 * Values are Markdown-escaped, so operator data cannot add markup. The contact kinds become inert tokens
 * (`ContactSpans`) and only when the contact exists; their values are not read here. In the admin preview an empty row
 * is marked only for a field that applies to the legal form; a detail the rules do not release for it (the same
 * `ReleasedConditionalFields` the public mapper uses) is left out like on the public page.
 */
final readonly class Placeholders
{
    private const string PATTERN = '/\{\{\s*([A-Za-z0-9_.-]{1,64})\s*\}\}/';

    public function __construct(private GetPublicOperator $operator, private GetSite $site, private ReleasedConditionalFields $released, private Clock $clock, private LoggerInterface $logger)
    {
    }

    /**
     * @param array{empty: string, legalForm: array<string, string>} $labels
     * @param Operator|null                                          $draft  an unsaved operator (the admin preview): its empty table rows stay, marked
     *
     * @return string|null the template with all placeholders resolved, or null while operator or site data are not set up
     */
    public function resolve(string $template, string $locale, array $labels, ?Operator $draft = null): ?string
    {
        $operator = ($this->operator)($draft);
        $site = ($this->site)();

        if (null === $operator || null === $site) {
            return null;
        }

        $warned = [];
        $lines = [];
        $released = $draft instanceof Operator ? $this->released->for($draft) : [];

        foreach (explode("\n", ContactSpans::neutralize($template)) as $line) {
            $filled = false;
            $applies = false;
            $text = preg_replace_callback(self::PATTERN, function (array $match) use ($operator, $site, $locale, $labels, $released, &$warned, &$filled, &$applies): string {
                $value = $this->value($match[1], $operator, $site, $locale, $labels);

                if (null === $value && !isset($warned[$match[1]])) {
                    $warned[$match[1]] = true;
                    $this->logger->warning('Placeholder is unknown or not public and renders empty.', ['placeholder' => $match[1]]);
                }
                $filled = $filled || '' !== trim($value ?? '');
                $applies = $applies || !str_starts_with($match[1], 'operator.public.details.') || \in_array(substr($match[1], \strlen('operator.public.details.')), $released, true);

                return $value ?? '';
            }, $line) ?? '';

            // a table row with placeholders, all of them empty: dropped on the public page; in the preview marked, unless no field of it applies to the legal form
            $lines[] = !$filled && $text !== $line && $this->isRow($line) ? ($draft instanceof Operator && $applies ? $this->marked($line, $labels['empty']) : null) : $text;
        }

        return implode("\n", $this->withoutEmptyTables($lines));
    }

    /**
     * The approved placeholders with their current public values, for the editor's help (SR-07): exactly the keys that
     * `resolve()` can fill, read through the same `value()`, so nothing of the private operator record can appear. The
     * contact kinds are listed without a value (`masked`): they are inert tokens that the browser decodes. A value is
     * plain text, not Markdown and not HTML.
     *
     * @param array{empty: string, legalForm: array<string, string>} $labels
     *
     * @return list<array{key: string, value: ?string, masked: bool}>|null null while operator or site data are not set up
     */
    public function catalog(string $locale, array $labels): ?array
    {
        $operator = ($this->operator)();
        $site = ($this->site)();

        if (null === $operator || null === $site) {
            return null;
        }
        $entries = array_map(static fn (ContactKind $kind): array => ['key' => 'operator.public.' . $kind->value, 'value' => null, 'masked' => true], ContactKind::cases());
        $keys = [...$this->paths('operator.public', array_diff_key($operator, ['contacts' => true])), ...$this->paths('site', $site), 'date.year'];

        foreach ($keys as $key) {
            $value = $this->value($key, $operator, $site, $locale, $labels);

            if (null !== $value) {
                $entries[] = ['key' => $key, 'value' => preg_replace('/\\\\([!-\/:-@\[-`{-~])/', '$1', $value), 'masked' => false];
            }
        }

        return $entries;
    }

    /**
     * @param array<array-key, mixed> $data
     *
     * @return list<string> the dotted paths of the leaves; a list of strings is one leaf
     */
    private function paths(string $prefix, array $data): array
    {
        $paths = [];

        foreach ($data as $name => $value) {
            $path = $prefix . '.' . $name;
            array_push($paths, ...(\is_array($value) && !array_is_list($value) ? $this->paths($path, $value) : [$path]));
        }

        return $paths;
    }

    /** The row of the preview with its first placeholder replaced by the "empty" marker and the others by nothing. */
    private function marked(string $row, string $label): string
    {
        $first = true;

        return preg_replace_callback(self::PATTERN, static function () use (&$first, $label): string {
            $text = $first ? '*(' . $label . ')*' : '';
            $first = false;

            return $text;
        }, $row) ?? $row;
    }

    /**
     * Removes a table that lost all its body rows (header, separator) and, if the section holds nothing else, its heading.
     *
     * @param list<string|null> $lines null marks a dropped row
     *
     * @return list<string>
     */
    private function withoutEmptyTables(array $lines): array
    {
        $out = [];
        $count = \count($lines);

        for ($i = 0; $i < $count; ++$i) {
            if (null === $lines[$i] || !$this->isRow($lines[$i])) {
                if (null !== $lines[$i]) {
                    $out[] = $lines[$i];
                }

                continue;
            }

            $end = $i;

            while ($end < $count && (null === $lines[$end] || $this->isRow($lines[$end]))) {
                ++$end;
            }
            $block = array_values(array_filter(\array_slice($lines, $i, $end - $i), static fn (?string $row): bool => null !== $row));

            if (\count($block) > 2 || \count($block) === $end - $i) {
                array_push($out, ...$block);
            } else {
                $this->dropHeading($out, \array_slice($lines, $end));
            }
            $i = $end - 1;
        }

        return $out;
    }

    /**
     * @param list<string>      $out  the output so far; its trailing heading goes when nothing but blank lines follows it up to the next heading
     * @param list<string|null> $rest
     */
    private function dropHeading(array &$out, array $rest): void
    {
        $next = array_find($rest, static fn (?string $line): bool => null !== $line && '' !== trim($line));
        $last = array_find_key(array_reverse($out, true), static fn (string $line): bool => '' !== trim($line));

        if ((null === $next || str_starts_with($next, '#')) && null !== $last && 1 === preg_match('/^#{2,6} /', $out[$last])) {
            $out = \array_slice($out, 0, $last);
        }
    }

    private function isRow(string $line): bool
    {
        return str_starts_with(ltrim($line), '|');
    }

    /**
     * @param array<string, mixed>                                   $operator
     * @param array<string, mixed>                                   $site
     * @param array{empty: string, legalForm: array<string, string>} $labels
     *
     * @return string|null null for an unknown or not renderable key; '' for a known key without a value
     */
    private function value(string $key, array $operator, array $site, string $locale, array $labels): ?string
    {
        if ('date.year' === $key) {
            return $this->clock->now()->format('Y');
        }

        if (str_starts_with($key, 'operator.public.')) {
            $path = substr($key, \strlen('operator.public.'));
            $kind = ContactKind::tryFrom($path);

            if ($kind instanceof ContactKind && ContactKind::Fax !== $kind) {
                return isset($operator['contacts'][$kind->value]) ? ContactSpans::token($kind) : '';
            }

            // `contacts.*` holds the encoded parts: they are reachable only through the contact kinds, never as a text path
            if (str_starts_with($path, 'contacts')) {
                return null;
            }

            return $this->label($path, $this->text($operator, $path), $locale, $labels);
        }

        return str_starts_with($key, 'site.') ? $this->text($site, substr($key, \strlen('site.'))) : null;
    }

    /**
     * The legal form as its name and a country code as the country name in the language of the page; a value without
     * a name (an unknown form or code) stays as it is.
     *
     * @param array{empty: string, legalForm: array<string, string>} $labels
     */
    private function label(string $path, ?string $value, string $locale, array $labels): ?string
    {
        if (null === $value || '' === $value) {
            return $value;
        }

        $raw = stripslashes($value);
        $name = match ($path) {
            'legalForm'                                     => $labels['legalForm'][$raw] ?? null,
            'address.countryCode', 'details.hostingCountry' => $this->country($raw, $locale),
            default                                         => null,
        };

        return null === $name ? $value : $this->escape($name);
    }

    /** ICU region name of an ISO 3166 code, null for anything ICU does not know (or without the intl extension). */
    private function country(string $code, string $locale): ?string
    {
        if (!class_exists(\Locale::class) || 1 !== preg_match('/^[A-Z]{2}$/', $code)) {
            return null;
        }
        $name = \Locale::getDisplayRegion('und-' . $code, $locale);

        return false === $name || '' === $name || $name === $code || $name === \Locale::getDisplayRegion('und-ZZ', $locale) ? null : $name;
    }

    /** @param array<array-key, mixed> $data */
    private function text(array $data, string $path): ?string
    {
        $value = $data;

        foreach (explode('.', $path) as $segment) {
            if (!\is_array($value) || !\array_key_exists($segment, $value)) {
                return null;
            }
            $value = $value[$segment];
        }

        if (\is_array($value) && array_is_list($value) && $value === array_filter($value, \is_string(...))) {
            $value = implode(', ', $value);
        }

        return match (true) {
            null === $value    => '',
            \is_string($value) => $this->escape($value),
            default            => null,
        };
    }

    /** Single line, every ASCII punctuation character backslash-escaped: literal text in CommonMark, whatever it contains. */
    private function escape(string $value): string
    {
        return preg_replace('/[!-\/:-@\[-`{-~]/', '\\\\$0', trim(preg_replace('/\s+/', ' ', ContactSpans::neutralize($value)) ?? '')) ?? '';
    }
}
