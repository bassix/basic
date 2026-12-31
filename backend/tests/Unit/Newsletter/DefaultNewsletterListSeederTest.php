<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Domain\FixtureLoad;
use App\Tests\Support\FixedClock;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DefaultNewsletterListSeederTest extends TestCase
{
    /** @return iterable<string, array{bool}> */
    public static function installations(): iterable
    {
        yield 'fresh installation' => [false];

        yield 'operator already has a private list' => [true];
    }

    #[DataProvider('installations')]
    public function testSeedsOnlyOnceAndRespectsOperatorListsAndDeletion(bool $existing): void
    {
        $now = new \DateTimeImmutable('2031-03-01T00:00:00Z');
        $operator = new NewsletterList('operator-id', 'private', ['en' => 'Operator list'], false, $now);
        $rows = $existing ? [$operator] : [];
        $receipt = null;
        $lists = self::createMock(NewsletterLists::class);
        $lists->method('all')->willReturnCallback(static function () use (&$rows): array { return $rows; });
        $lists->expects($existing ? self::never() : self::once())->method('save')->willReturnCallback(static function (NewsletterList $list) use (&$rows): void { $rows[] = $list; });
        $em = self::createMock(EntityManagerInterface::class);
        $em->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $work());
        $em->expects(self::exactly(3))->method('find')->with(FixtureLoad::class, 'newsletter-default-initialized')->willReturnCallback(static function () use (&$receipt): ?FixtureLoad { return $receipt; });
        $em->expects(self::once())->method('persist')->willReturnCallback(static function (FixtureLoad $marker) use (&$receipt): void { $receipt = $marker; });
        $seed = new DefaultNewsletterListSeeder($lists, $em, new FixedClock($now->format(DATE_ATOM)));

        $seed->seed();
        self::assertCount(1, $rows);
        $list = $rows[0];

        if ($existing) {
            self::assertSame($operator, $list);
            self::assertSame(['en' => 'Operator list'], $list->names());
            self::assertFalse($list->isPublic());
        } else {
            self::assertSame(DefaultNewsletterListSeeder::LIST_ID, $list->id);
            self::assertSame('newsletter', $list->key());
            self::assertTrue($list->isPublic());
            self::assertSame(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], array_keys($list->names()));
            self::assertSame('Newsletter', $list->nameIn('en'));
            self::assertEquals($now, $list->createdAt);
            $list->change('renamed', ['en' => 'Operator rename'], false);
        }
        $seed->seed();
        self::assertSame([$list], $rows);
        self::assertFalse($list->isPublic());
        $rows = [];
        // A new seeder instance observes the database receipt after an operator deletes the final list.
        new DefaultNewsletterListSeeder($lists, $em, new FixedClock($now->format(DATE_ATOM)))->seed();
        self::assertSame([], $rows);
    }
}
