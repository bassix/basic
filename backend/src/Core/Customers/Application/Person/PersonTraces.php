<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Person;
use App\Core\Shared\Application\FoldedText;

/**
 * By what a text speaks of one person: their names, e-mail addresses and telephone numbers (R-31-128, R-31-130). Staff look at
 * what it finds, and nothing else is decided by it: no file and no removal follows from its answer (#3060). So it stays simple
 * and finds more than it should rather than less. `PersonTracesTest` holds the table.
 */
final readonly class PersonTraces
{
    /** Letters that two people write in two ways. An accent alone is none of them: `FoldedText` takes it away. */
    private const array SPELLINGS = ['ä' => 'ae', 'ö' => 'oe', 'ü' => 'ue', 'ß' => 'ss', 'ø' => 'o', 'ł' => 'l', 'đ' => 'd', 'æ' => 'ae', 'œ' => 'oe'];

    /** What people write between the digits of a number. */
    private const string GAP = '[^\p{L}\p{N}+]*+';

    /** As many digits at the end tell one number from another, however the beginning is written. */
    private const int TAIL = 7;

    /** For texts in which the spelling does not matter. */
    private ?string $words;

    /** For somebody whose whole name is one letter: an "a" is a word of many a text, an "A" less often. */
    private ?string $letter;

    /**
     * For the text as it stands. One for each address: all of them together can be too long for one pattern.
     *
     * @var list<string>
     */
    private array $addresses;

    /** @var list<string> the same for the numbers */
    private array $numbers;

    /**
     * @param list<string> $names    the first and the last name
     * @param list<string> $contacts e-mail addresses and numbers
     */
    private function __construct(array $names, array $contacts)
    {
        $whole = implode(' ', $names);
        $long = array_values(array_filter($names, static fn (string $name): bool => 1 < mb_strlen($name)));
        $letter = 1 === mb_strlen($whole) ? $whole : null;

        // Nothing but letters: then only the whole name tells.
        if ([] === $long && '' !== $whole && null === $letter) {
            $long = [$whole];
        }
        $this->words = $this->word(array_merge([], ...array_map(static fn (string $name): array => array_map(static fn (string $form): string => (string) preg_replace('/[\s-]+/', '\.?[\s-]+', preg_quote(str_replace('-', ' ', $form), '/')), self::forms($name)), $long)), '(?:[\'’]?s)?');
        $this->letter = null === $letter ? null : $this->word([preg_quote($letter, '/')], '');
        $mails = array_values(array_filter($contacts, static fn (string $contact): bool => str_contains($contact, '@')));
        $this->addresses = array_map(static fn (string $mail): string => '/(?<![\p{L}\p{N}._%+-])' . preg_quote(self::folded($mail), '/') . '(?!\.?[\p{L}\p{N}-])/u', $mails);
        $digits = array_filter(array_map(static fn (string $number): string => (string) preg_replace('/\D+/', '', $number), array_diff($contacts, $mails)), static fn (string $number): bool => '' !== $number);
        $this->numbers = array_values(array_map(static fn (string $number): string => '/' . (self::TAIL > \strlen($number) ? '(?<!\d)' : '') . implode(self::GAP, str_split(substr($number, -self::TAIL))) . '(?!\d)/u', $digits));
    }

    /** @param list<string> $contacts every e-mail address and number that is kept of this person, wherever it stands */
    public static function of(Person $person, array $contacts): self
    {
        return new self(
            array_values(array_filter([self::plain((string) $person->firstName), self::plain((string) $person->lastName)], static fn (string $name): bool => '' !== $name)),
            array_values(array_filter([(string) $person->email, ...$contacts], static fn (string $contact): bool => '' !== $contact)),
        );
    }

    /** @param string $company its name in the text speaks of the company, also when it is the name of a person */
    public function in(string $text, string $company = ''): bool
    {
        $text = self::plain($text);

        return array_any($this->addresses, static fn (string $one): bool => 1 === preg_match($one, self::folded($text)))
            || array_any($this->numbers, static fn (string $one): bool => 1 === preg_match($one, $text))
            || (null !== $this->letter && 1 === preg_match($this->letter, $text))
            || (null !== $this->words && array_any(self::forms($text), fn (string $form, int $n): bool => $this->named($form, self::forms($company)[$n] ?? '')));
    }

    /** Whether a name stands in the text at a place that is not the name of the company. The text stays whole: nothing is taken out of it. */
    private function named(string $text, string $company): bool
    {
        preg_match_all((string) $this->words, $text, $names, \PREG_OFFSET_CAPTURE);
        $firm = $this->word('' === $company ? [] : [preg_quote($company, '/')], '');
        null === $firm ? $firms = [[]] : preg_match_all($firm, $text, $firms, \PREG_OFFSET_CAPTURE);

        return array_any($names[0], static fn (array $name): bool => !array_any($firms[0], static fn (array $one): bool => $one[1] <= $name[1] && $name[1] + \strlen($name[0]) <= $one[1] + \strlen($one[0])));
    }

    /** @param list<string> $patterns */
    private function word(array $patterns, string $ending): ?string
    {
        return [] === $patterns ? null : '/(?<![\p{L}\p{N}])(?:' . implode('|', $patterns) . ')' . $ending . '(?![\p{L}\p{N}])/u';
    }

    /**
     * Both spellings, always in this order, so a "Müller" is found as "Muller" and as "Mueller", and the other way round.
     *
     * @return array{string, string}
     */
    private static function forms(string $text): array
    {
        $lower = mb_strtolower($text);

        return [self::folded(strtr($lower, array_diff_key(self::SPELLINGS, ['ä' => true, 'ö' => true, 'ü' => true]))), self::folded(strtr($lower, self::SPELLINGS))];
    }

    private static function folded(string $text): string
    {
        return FoldedText::of($text);
    }

    /** One kind of space and of dash, as a word processor would not leave them. */
    private static function plain(string $text): string
    {
        return trim((string) preg_replace(['/[\s\p{Z}]+/u', '/\p{Pd}/u'], [' ', '-'], (string) \Normalizer::normalize($text, \Normalizer::FORM_C)));
    }
}
