<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Domain\LegalRevision;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class LegalRevisionTest extends TestCase
{
    public function testASnapshotCarriesItsValues(): void
    {
        $revision = $this->revision('Title', 'Text');

        self::assertSame('Title', $revision->title);
        self::assertSame(LegalRevision::DRAFT, $revision->state);
        self::assertNull($revision->live);
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidContent(): iterable
    {
        yield 'empty title' => [' ', 'Body'];

        yield 'multi-line title' => ["A\nB", 'Body'];

        yield 'long title' => [str_repeat('a', 201), 'Body'];

        yield 'sequence split across fields' => ["Title\xC2", "\xA0Body"];

        yield 'empty body' => ['Title', "  \n"];

        yield 'oversized body' => ['Title', str_repeat('a', LegalRevision::MAX_BODY_BYTES + 1)];
    }

    #[DataProvider('invalidContent')]
    public function testInvalidContentIsRefused(string $title, string $body): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->revision($title, $body);
    }

    public function testAnUnknownKindOrStateIsRefused(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->revision(kind: 'cookies');
    }
    private function revision(string $title = 'Imprint', string $body = 'Body', string $kind = 'imprint', string $state = LegalRevision::DRAFT): LegalRevision
    {
        return new LegalRevision('id-1', $kind, 'de', 1, $state, null, $title, $body, 'author-1', 1, new \DateTimeImmutable('2026-11-05T10:00:00Z'), null);
    }
}
