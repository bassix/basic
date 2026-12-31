<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\SettingsAreas;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * Contract with the admin UI and its fake adapter: the same table is `spam word rules` in
 * `frontend/libs/core/contexts/website/api/admin/settings.spec.ts`, and the limits are read from `settings.ts` itself.
 */
#[Group('critical')]
final class SpamWordRulesTest extends TestCase
{
    public function testTheFrontendLimitsAreTheServerLimits(): void
    {
        $source = (string) file_get_contents(\dirname(__DIR__, 4) . '/frontend/libs/core/contexts/website/api/admin/settings.ts');

        self::assertSame(1, preg_match('/SPAM_WORD_MAX_LENGTH = (\d+);/', $source, $length));
        self::assertSame(1, preg_match('/SPAM_WORDS_MAX = (\d+);/', $source, $count));
        self::assertSame(
            [Settings::SPAM_WORD_MAX_LENGTH, Settings::SPAM_WORDS_MAX],
            [(int) ($length[1] ?? 0), (int) ($count[1] ?? 0)],
        );
    }

    /** @param list<string> $others */
    #[DataProvider('rules')]
    public function testTheServerJudgesAWordLikeTheUi(string $word, array $others, ?string $code): void
    {
        self::assertSame($code, $this->codeOf([...$others, $word], \count($others)));
    }

    /** @return iterable<string, array{string, list<string>, ?string}> */
    public static function rules(): iterable
    {
        yield 'fine' => ['casino', ['bingo'], null];

        yield 'blank' => ['   ', [], 'required'];

        yield 'too long' => [str_repeat('x', 101), [], 'too_long'];

        yield '100 letters' => [str_repeat('ä', 100), [], null];

        yield 'control character' => ["a\x07b", [], 'invalid'];

        yield 'same word' => ['spam', ['spam'], 'invalid'];

        yield 'other case' => ['SPAM', ['spam'], 'invalid'];

        yield 'padded' => [' spam ', ['spam'], 'invalid'];

        yield 'non-breaking space only' => ["\u{A0}", [], null];

        yield 'unicode case' => ['ÄPFEL', ['äpfel'], 'invalid'];
    }

    public function testMoreThanTheLimitIsRefusedOnTheList(): void
    {
        $words = array_map(static fn (int $i): string => 'w' . $i, range(1, Settings::SPAM_WORDS_MAX + 1));

        self::assertSame('too_long', $this->codeOf($words, null, 'antispam.spamWords'));
    }

    /** @param list<string> $words */
    private function codeOf(array $words, ?int $index, ?string $field = null): ?string
    {
        try {
            SettingsAreas::check('security', ['antispam' => [
                'challenge' => 'all',
                'spamWords' => $words,
                'budgets'   => ['intakePerHour' => 5, 'queueMax' => 250, 'mailsPerHour' => 25],
            ]]);
        } catch (Rejected $rejected) {
            $field ??= 'antispam.spamWords.' . $index;

            foreach ($rejected->violations as $violation) {
                if ($violation['field'] === $field) {
                    return $violation['code'];
                }
            }
        }

        return null;
    }
}
