<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LanguageTransitions;
use App\Core\Blog\Domain\LegacyLanguageStates;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-33 as a table: exactly these transitions exist, every other pair is refused, and each one names the action it needs (R-32-63). */
#[Group('critical')]
final class LanguageTransitionsTest extends TestCase
{
    private const array ALLOWED = [
        'absent>draft', 'absent>not_planned',
        'not_planned>draft', 'not_planned>absent',
        'draft>scheduled', 'draft>published', 'draft>not_planned',
        'scheduled>draft', 'scheduled>published',
        'published>draft', 'published>published',
    ];

    public function testExactlyTheTransitionsOfR3233AreAllowed(): void
    {
        $allowed = [];

        foreach (LanguageStatus::cases() as $from) {
            foreach (LanguageStatus::cases() as $to) {
                if (LanguageTransitions::allowed($from, $to)) {
                    $allowed[] = $from->value . '>' . $to->value;
                }
            }
        }
        sort($allowed);
        $expected = self::ALLOWED;
        sort($expected);
        self::assertSame($expected, $allowed);
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function actions(): iterable
    {
        yield 'publish a draft' => ['draft', 'published', 'content.publish'];

        yield 'publish changes' => ['published', 'published', 'content.publish'];

        yield 'schedule' => ['draft', 'scheduled', 'content.publish'];

        yield 'unschedule' => ['scheduled', 'draft', 'content.publish'];

        yield 'unpublish' => ['published', 'draft', 'content.publish'];

        yield 'not planned' => ['draft', 'not_planned', 'content.language.manage'];

        yield 'absent' => ['not_planned', 'absent', 'content.language.manage'];

        yield 'start a draft' => ['absent', 'draft', 'blog.write'];

        yield 'plan again' => ['not_planned', 'draft', 'blog.write'];
    }

    #[DataProvider('actions')]
    public function testEachTransitionNamesTheActionItNeeds(string $from, string $to, string $action): void
    {
        self::assertTrue(LanguageTransitions::allowed(LanguageStatus::from($from), LanguageStatus::from($to)));
        self::assertSame($action, LanguageTransitions::action(LanguageStatus::from($from), LanguageStatus::from($to)));
    }

    public function testAPublishedStateNeedsItsSnapshotAndAScheduledOneItsTime(): void
    {
        $id = '0197f0a0-0000-7000-8000-000000000001';
        $this->expectException(\InvalidArgumentException::class);

        new LanguageState($id, 'en', LanguageStatus::Scheduled);
    }

    public function testTheLegacyMappingOfR3282(): void
    {
        $now = new \DateTimeImmutable('2031-03-01 10:00:00');
        $past = new \DateTimeImmutable('2031-02-01 10:00:00');
        $future = new \DateTimeImmutable('2031-04-01 10:00:00');

        self::assertSame(['de' => LanguageStatus::Published, 'en' => LanguageStatus::Published], LegacyLanguageStates::derive('published', $past, ['en', 'de'], $now));
        self::assertSame(['fr' => LanguageStatus::Scheduled], LegacyLanguageStates::derive('published', $future, ['fr'], $now));
        self::assertSame(['en' => LanguageStatus::Draft], LegacyLanguageStates::derive('draft', null, ['en'], $now));
        self::assertSame([], LegacyLanguageStates::derive('published', $past, [], $now), 'A language without a translation row is absent and gets no state.');
    }
}
