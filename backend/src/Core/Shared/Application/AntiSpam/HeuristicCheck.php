<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * Content heuristic (R-95-13, revised 2026-10-29) over the visitor's text. Deciding alone: more than two links or a word of
 * `Settings.antispam.spamWords` (whole word or phrase, case-insensitive). Shouting is a weak signal and never decides alone:
 * a free text (`message` or a string value of `extra`) with at least 20 uppercase letters and no lowercase letter is spam
 * only together with a link. Name, subject and every other field are never judged by case. Quarantine is not the bin: the
 * admin releases false positives.
 */
#[AutoconfigureTag('app.spam_check', ['priority' => 200])]
final readonly class HeuristicCheck implements SpamCheck
{
    public const int MAX_LINKS = 2;

    public const int SHOUTING_MIN_LETTERS = 20;

    private const string LINK = '~(?:https?://|www\.)\S~i';

    private const string URL = '~(?:https?://|www\.)\S*~i';

    public function __construct(private AntiSpamSettings $settings)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        $text = $submission->text();
        $links = (int) preg_match_all(self::LINK, $text);

        if ($links > self::MAX_LINKS) {
            return Verdict::spam('links');
        }

        foreach ($this->settings->spamWords() as $word) {
            if (1 === preg_match('/(?<![\p{L}\p{N}])' . preg_quote($word, '/') . '(?![\p{L}\p{N}])/iu', $text)) {
                return Verdict::spam('spam_word');
            }
        }

        if ($links > 0 && array_any($this->freeTexts($submission), $this->shouts(...))) {
            return Verdict::spam('uppercase');
        }

        return null;
    }

    /** @return list<string> the message and the string values of `extra`; name and subject are short and never judged by case */
    private function freeTexts(Submission $submission): array
    {
        return [$submission->fields['message'] ?? '', ...array_values(array_filter($submission->extra, is_string(...)))];
    }

    /**
     * Links are not text and are left out (a URL is usually lowercase). Uncased scripts (Arabic, Chinese) have no uppercase
     * letter and never shout; one lowercase letter means mixed case.
     */
    private function shouts(string $text): bool
    {
        $text = (string) preg_replace(self::URL, ' ', $text);

        return 0 === preg_match('/\p{Ll}/u', $text) && preg_match_all('/\p{Lu}/u', $text) >= self::SHOUTING_MIN_LETTERS;
    }
}
