<?php

declare(strict_types=1);

namespace App\Tests\Unit\Content;

use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PagePath;
use App\Core\Content\Domain\PageTranslation;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
#[Group('critical')]
final class ContentDomainTest extends TestCase
{
    /** @return iterable<string, array{int}> */
    public static function invalidBlockCounts(): iterable
    {
        yield 'empty' => [0];

        yield 'too many' => [61];
    }

    #[DataProvider('invalidBlockCounts')]
    public function testContentRequiresOneToSixtyBlocks(int $count): void
    {
        $blocks = [];

        for ($i = 0; $i < $count; ++$i) {
            $blocks[] = new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], ['en' => ['body' => 'Text']]);
        }
        $this->expectException(\InvalidArgumentException::class);
        new Content(Uuid::v7()->toRfc4122(), 'Section', $blocks);
    }

    /** @return iterable<string, array{list<PageContent>}> */
    public static function invalidPlacements(): iterable
    {
        $id = Uuid::v7()->toRfc4122();

        yield 'duplicate content' => [[new PageContent($id), new PageContent($id, position: 1)]];

        yield 'non-dense order' => [[new PageContent($id, position: 1)]];
        $contents = [];

        for ($i = 0; $i < 21; ++$i) {
            $contents[] = new PageContent(Uuid::v7()->toRfc4122(), position: $i);
        }

        yield 'more than twenty' => [$contents];
    }

    /** @param list<PageContent> $contents */
    #[DataProvider('invalidPlacements')]
    public function testPageRefusesDuplicateExcessiveAndNonDenseContents(array $contents): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new Page(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), [new PageTranslation('en', 'Page', 'page')], $contents);
    }

    public function testOnlyDeclaredZonesAreAccepted(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new PageContent(Uuid::v7()->toRfc4122(), 'sidebar');
    }

    /** @return iterable<string, array{?string, ?string}> */
    public static function invalidPathOwners(): iterable
    {
        yield 'neither' => [null, null];

        yield 'both' => ['page', 'group'];

        yield 'empty page' => ['', null];

        yield 'empty entry' => [null, ''];
    }

    #[DataProvider('invalidPathOwners')]
    public function testAddressRequiresExactlyOneOwner(?string $page, ?string $entry): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new PagePath('en', 'address', pageId: $page, entryId: $entry);
    }

    public function testSlugsRefuseEmptySegmentsAndReservedCharacters(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new PageTranslation('en', 'Page', 'unsafe/slug');
    }

    /** @return iterable<string, array{?string, ?string, bool}> */
    public static function visibilityPeriods(): iterable
    {
        yield 'unbounded' => [null, null, true];

        yield 'start only' => ['2026-11-26', null, true];

        yield 'end only' => [null, '2026-11-27', true];

        yield 'increasing bounds' => ['2026-11-26', '2026-11-27', true];

        yield 'equal bounds' => ['2026-11-26', '2026-11-26', false];

        yield 'reversed bounds' => ['2026-11-27', '2026-11-26', false];
    }

    #[DataProvider('visibilityPeriods')]
    public function testPageVisibilityAcceptsOptionalBoundsAndRequiresIncreasingDates(?string $from, ?string $until, bool $valid): void
    {
        $start = null === $from ? null : new \DateTimeImmutable($from);
        $end = null === $until ? null : new \DateTimeImmutable($until);

        if (!$valid) {
            $this->expectException(\InvalidArgumentException::class);
        }

        $page = new Page(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), [new PageTranslation('en', 'Page', 'page')], visibleFrom: $start, visibleUntil: $end);
        self::assertSame($start, $page->visibleFrom);
        self::assertSame($end, $page->visibleUntil);
    }
}
