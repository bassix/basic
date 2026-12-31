<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaDefaultTitle;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaDefaultTitleTest extends TestCase
{
    public function testFilenameTitleMatchesTheAdminFallback(): void
    {
        self::assertSame('summer trip final photo', MediaDefaultTitle::fromFilename('  summer_trip-final.photo.png'));
        self::assertSame('no extension', MediaDefaultTitle::fromFilename('  no-extension  '));
        self::assertSame('', MediaDefaultTitle::fromFilename(null));
        self::assertSame(str_repeat('😀', 500), MediaDefaultTitle::fromFilename(str_repeat('😀', 501) . '.png'));
        self::assertSame('', MediaDefaultTitle::fromFilename('.png'));
        self::assertSame('', MediaDefaultTitle::fromFilename('_--_.png'));
        self::assertSame('team photo 2026', MediaDefaultTitle::fromFilename('team-photo_2026.jpg'));
        self::assertSame('photo', MediaDefaultTitle::fromFilename("\u{00A0}photo\u{00A0}.png"));
        self::assertSame(str_repeat('a', 499), MediaDefaultTitle::fromFilename(str_repeat('a', 499) . '-b.png'));
    }
}
