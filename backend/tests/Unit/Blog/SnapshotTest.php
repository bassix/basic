<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Domain\Snapshot;
use App\Core\Content\Domain\Block;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SnapshotTest extends TestCase
{
    public function testNullBlockPeriodsKeepTheLegacyDigestButPeriodsChangeIt(): void
    {
        $legacy = ['id' => 'block', 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => ['en' => ['body' => 'Body']], 'omittedIn' => []];
        $block = new Block('block', 'text', 1, [], ['en' => ['body' => 'Body']]);
        $fields = ['Title', 'slug', 'Teaser', 'Body', null, null, false, false, null];
        $expected = hash('sha256', json_encode([[$legacy], ...$fields], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));

        self::assertSame($expected, Snapshot::digestOf([$block->toArray()], ...$fields));
        self::assertSame($expected, Snapshot::digestOf([$block->toArray()], ...$fields, teaserCaption: ''));
        self::assertNotSame($expected, Snapshot::digestOf([$block->toArray()], ...$fields, teaserCaption: 'Coast'));

        foreach (['visibleFrom', 'visibleUntil'] as $key) {
            self::assertNotSame($expected, Snapshot::digestOf([array_replace($block->toArray(), [$key => '2031-03-04T10:00:00+00:00'])], ...$fields));
        }
    }
}
