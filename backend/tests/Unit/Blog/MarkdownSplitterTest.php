<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\Upgrade\MarkdownSplitter;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The split rule of R-32-83: never truncate, prefer a heading or paragraph break, never inside a code fence. */
#[Group('critical')]
final class MarkdownSplitterTest extends TestCase
{
    public function testAShortBodyIsOneUnchangedChunk(): void
    {
        self::assertSame(["# A\n\ntext"], MarkdownSplitter::split("# A\n\ntext", 20));
    }

    public function testItSplitsAtTheLastParagraphBreakAndKeepsEveryCharacter(): void
    {
        $body = "one one one\n\ntwo two two\n\nthree three three";
        $chunks = MarkdownSplitter::split($body, 30);

        self::assertSame(["one one one\n\ntwo two two\n\n", 'three three three'], $chunks);
        self::assertSame($body, implode('', $chunks));
    }

    public function testAHeadingStartsTheNextChunkAndStaysWithItsText(): void
    {
        $body = "intro intro\n\n## Head\n\nbody body body body";

        self::assertSame(["intro intro\n\n", "## Head\n\nbody body body body"], MarkdownSplitter::split($body, 30));
    }

    public function testABreakInsideACodeFenceIsNotUsed(): void
    {
        $body = "text\n\n```\ncode\n\nmore code\n```\n\nend";
        $chunks = MarkdownSplitter::split($body, 22);

        self::assertSame($body, implode('', $chunks));
        self::assertSame("text\n\n", $chunks[0]);
    }

    public function testWithoutAnyBreakItCutsAtTheLimitAndCountsCharactersNotBytes(): void
    {
        $body = str_repeat('é', 25);
        $chunks = MarkdownSplitter::split($body, 10);

        self::assertSame([10, 10, 5], array_map(mb_strlen(...), $chunks));
        self::assertSame($body, implode('', $chunks));
    }
}
