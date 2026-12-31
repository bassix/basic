<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Infrastructure\Markdown\BodyMediaBlocks;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class BodyMediaBlocksTest extends TestCase
{
    private const string ONE = '019abaaa-0000-7000-8000-000000000001';
    private const string TWO = '019abaaa-0000-7000-8000-000000000002';

    /** @param list<string> $expected */
    #[DataProvider('sources')]
    public function testOnlyActualValidMediaBlocksBecomeReferences(string $source, array $expected): void
    {
        $blocks = new BodyMediaBlocks();
        self::assertSame($expected, $blocks->ids($blocks->document($source)));
    }

    /** @return iterable<string, array{string, list<string>}> */
    public static function sources(): iterable
    {
        $image = "```bx-image\n" . json_encode(['id' => self::ONE], \JSON_THROW_ON_ERROR) . "\n```\n";

        yield 'image' => [$image, [self::ONE]];

        $pair = "```bx-image\n" . json_encode(['id' => self::ONE, 'darkId' => strtoupper(self::TWO)], \JSON_THROW_ON_ERROR) . "\n```\n";

        yield 'paired references' => [$pair, [self::ONE, self::TWO]];

        yield 'paired duplicates' => [str_replace(strtoupper(self::TWO), self::ONE, $pair), [self::ONE]];

        yield 'escaped dark reference' => [str_replace(strtoupper(self::TWO), '\\u0030' . substr(self::TWO, 1), $pair), [self::ONE, self::TWO]];

        foreach ([null, '', 1, [], 'https://outside.invalid/image', self::TWO . '" onclick="evil()'] as $invalid) {
            $source = "```bx-image\n" . json_encode(['id' => self::ONE, 'darkId' => $invalid], \JSON_THROW_ON_ERROR) . "\n```";

            yield 'invalid dark reference ' . json_encode($invalid, \JSON_THROW_ON_ERROR) => [$source, []];
        }

        $galleryPair = ['items' => [['id' => self::ONE, 'darkId' => self::TWO], ['id' => self::TWO]]];

        yield 'paired gallery discovery' => ["```bx-gallery\n" . json_encode($galleryPair, \JSON_THROW_ON_ERROR) . "\n```", [self::ONE, self::TWO]];

        yield 'uppercase' => [str_replace(self::ONE, strtoupper(self::ONE), $image), [self::ONE]];

        yield 'JSON escape' => [str_replace(self::ONE, '\\u0030' . substr(self::ONE, 1), $image), [self::ONE]];

        yield 'tilde fence' => [str_replace('```', '~~~', $image), [self::ONE]];

        yield 'ordinary code' => [str_replace('bx-image', 'json', $image), []];

        yield 'indented code' => [implode("\n", array_map(static fn (string $line): string => '    ' . $line, explode("\n", $image))), []];

        yield 'outer code fence' => ["````text\n" . $image . "````\n", []];

        yield 'plain ID' => [self::ONE, []];

        yield 'invalid JSON' => ["```bx-image\n{broken}\n```", []];

        yield 'unknown field' => [str_replace('}', ',"src":"https://outside.invalid/image"}', $image), []];

        yield 'unsafe optional link' => [str_replace('}', ',"link":"javascript:alert(1)"}', $image), []];

        yield 'control character in metadata' => [str_replace('}', ',"alt":"bad\\u0000text"}', $image), []];

        yield 'invalid alignment' => [str_replace('}', ',"align":"fixed"}', $image), []];

        yield 'gallery order and deduplication across blocks' => ["```bx-gallery\n" . json_encode(['items' => [['id' => self::TWO], ['id' => self::ONE]]], \JSON_THROW_ON_ERROR) . "\n```\n\n" . $image, [self::TWO, self::ONE]];

        yield 'gallery lightbox flag' => ["```bx-gallery\n" . json_encode(['items' => [['id' => self::ONE]], 'lightbox' => true], \JSON_THROW_ON_ERROR) . "\n```", [self::ONE]];

        yield 'gallery lightbox must be boolean' => ["```bx-gallery\n" . json_encode(['items' => [['id' => self::ONE]], 'lightbox' => 'yes'], \JSON_THROW_ON_ERROR) . "\n```", []];

        yield 'gallery unknown member' => ["```bx-gallery\n" . json_encode(['items' => [['id' => self::ONE]], 'zoom' => true], \JSON_THROW_ON_ERROR) . "\n```", []];

        yield 'bounded gallery' => ["```bx-gallery\n" . json_encode(['items' => array_fill(0, 21, ['id' => self::ONE])], \JSON_THROW_ON_ERROR) . "\n```", []];
    }
}
