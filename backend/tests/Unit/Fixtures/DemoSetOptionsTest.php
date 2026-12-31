<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Content\Domain\PageTranslation;
use App\Core\Fixtures\DemoListingText;
use App\Core\Fixtures\DemoPublication;
use App\Core\Fixtures\DemoTerms;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DemoSetOptionsTest extends TestCase
{
    public function testListingSeoIsOptionalAndUsesOnlyTheRequestedLanguage(): void
    {
        $node = ['seoTitle' => ['de' => 'Suchergebnis'], 'metaDescription' => ['de' => 'Beschreibung']];
        self::assertSame('Suchergebnis', DemoListingText::seoTitle($node, 'de'));
        self::assertSame('Beschreibung', DemoListingText::metaDescription($node, 'de'));
        self::assertSame('', DemoListingText::seoTitle($node, 'en'));
        self::assertSame('', DemoListingText::metaDescription([], 'en'));
    }

    /** @param array<string, mixed> $node */
    #[DataProvider('invalidListingSeo')]
    public function testInvalidListingSeoIsRefused(array $node): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new PageTranslation(
            'en',
            'News',
            'news',
            seoTitle: DemoListingText::seoTitle($node, 'en'),
            metaDescription: DemoListingText::metaDescription($node, 'en'),
        );
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidListingSeo(): iterable
    {
        yield 'title is not a language map' => [['seoTitle' => 'Title']];

        yield 'description is not text' => [['metaDescription' => ['en' => 42]]];

        yield 'title exceeds the post limit' => [['seoTitle' => ['en' => str_repeat('x', 201)]]];

        yield 'description exceeds the post limit' => [['metaDescription' => ['en' => str_repeat('x', 161)]]];
    }

    public function testTheOptionalPageEyebrowIsBounded(): void
    {
        $text = new PageTranslation('en', 'Title', 'title', eyebrow: 'Journal');
        self::assertSame('Journal', $text->eyebrow);
        self::assertSame('', new PageTranslation('de', 'Titel', 'titel')->eyebrow);
        $this->expectException(\InvalidArgumentException::class);
        new PageTranslation('en', 'Title', 'title', eyebrow: str_repeat('x', 201));
    }

    public function testTermsAcceptOnlyTheSetsLanguagesWithoutInventingTranslations(): void
    {
        foreach ([['de' => 'Anleitung'], ['Anleitung']] as $names) {
            $terms = DemoTerms::read(['tags' => ['guide' => $names]], ['de']);
            self::assertSame(['guide' => ['de' => 'Anleitung']], $terms['tags']);
            self::assertSame([], $terms['categories']);
        }
        $legacy = ['Guide', 'Anleitung', 'Poradnik', 'Guide', 'Guía', 'Gids', 'Guida'];
        $terms = DemoTerms::read(['tags' => ['guide' => $legacy]], ['de']);
        self::assertSame('Anleitung', $terms['tags']['guide']['de']);
        self::assertCount(7, $terms['tags']['guide']);
    }

    public function testAnUnknownTermLanguageIsRefused(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        DemoTerms::read(['tags' => ['guide' => ['xx' => 'Unknown']]], ['de']);
    }

    public function testAbsoluteDatesAreStableAndTakePrecedenceOverRelativeOffsets(): void
    {
        $row = DemoPublication::read(['publishedAt' => '2020-01-02', 'daysAgo' => 1]);
        $now = new \DateTimeImmutable('2026-12-02T12:00:00Z');
        self::assertSame('2020-01-02T00:00:00+00:00', DemoPublication::date($row, $now)->format(DATE_ATOM));
        self::assertEquals(DemoPublication::date($row, $now), DemoPublication::date($row, $now->modify('+1 day')));
        $offset = DemoPublication::read(['daysAgo' => 2]);
        self::assertEquals($now->modify('-2 days'), DemoPublication::date($offset, $now));
        $timezone = DemoPublication::read(['publishedAt' => '2020-01-02T01:00:00+01:00']);
        self::assertEquals(DemoPublication::date($row, $now), DemoPublication::date($timezone, $now));
    }

    #[DataProvider('invalidDates')]
    public function testInvalidDatesAreRefusedBeforeLoading(mixed $date): void
    {
        $this->expectException(\InvalidArgumentException::class);
        DemoPublication::read(['publishedAt' => $date]);
    }

    public function testMalformedTimestampPreservesTheParserFailure(): void
    {
        try {
            DemoPublication::read(['publishedAt' => '2026-12-02T25:00:00Z']);
        } catch (\InvalidArgumentException $error) {
            $previous = $error->getPrevious();
            self::assertInstanceOf(\DateMalformedStringException::class, $previous);
            self::assertSame($previous->getCode(), $error->getCode());

            return;
        }

        self::fail('A malformed timestamp must be refused.');
    }

    /** @return iterable<string, array{mixed}> */
    public static function invalidDates(): iterable
    {
        yield 'invalid day' => ['2026-02-30'];

        yield 'relative expression' => ['yesterday'];

        yield 'no timezone' => ['2026-12-02T12:00:00'];

        yield 'invalid timezone' => ['2026-12-02T12:00:00+99:00'];

        yield 'wrong type' => [12];

        yield 'missing both choices' => [null];
    }
}
