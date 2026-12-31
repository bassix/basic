<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaSearchText;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaSearchTextTest extends TestCase
{
    /** @return iterable<string, array{?string, ?string}> */
    public static function filenames(): iterable
    {
        yield 'unix path' => ['/tmp/../Summer.png', 'Summer.png'];

        yield 'multibyte path' => ['Ärger/Grüße.jpg', 'Grüße.jpg'];

        yield 'multibyte windows path' => ['Ärger\\Grüße', 'Grüße'];

        yield 'extensionless name' => ['Ärger', 'Ärger'];

        yield 'windows path' => ['C:\\photos\\..\\Summer.png', 'Summer.png'];

        yield 'mixed paths' => ['../photos\\Summer.png', 'Summer.png'];

        yield 'dot path' => ['..', null];

        yield 'control and bidi' => ["lake\x00\n\x7f\u{202e}\u{2067}.png", 'lake.png'];

        yield 'markup' => ['<b>lake</b>.png', 'lake.png'];

        yield 'markup without paths' => ['<img onerror=alert(1)>.png', '.png'];

        yield 'long' => [str_repeat('ä', 300) . '.png', str_repeat('ä', 255)];

        yield 'NFC' => ["Cafe\u{301}.png", 'Café.png'];

        yield 'empty' => ['', null];

        yield 'missing' => [null, null];

        yield 'only controls' => [" \n\u{202e} ", null];
    }

    #[DataProvider('filenames')]
    public function testOnlyBoundedDisplayBasenamesAreStored(?string $input, ?string $expected): void
    {
        self::assertSame($expected, MediaSearchText::filename($input));
    }

    public function testUnicodeSearchUsesTheSameLowercaseNfcForm(): void
    {
        self::assertSame('café żółć', MediaSearchText::normalize("CAFE\u{301} ŻÓŁĆ"));
    }

    public function testMultibyteTitleAndExtensionDoNotDependOnProcessLocale(): void
    {
        self::assertSame('Grüße', MediaSearchText::stem('Ärger/Grüße.jpg'));
        self::assertSame('Grüße', MediaSearchText::stem('Ärger\\Grüße'));
        self::assertSame('jpg', MediaSearchText::extension('Ärger/Grüße.jpg'));
        self::assertSame('', MediaSearchText::extension('Grüße'));
        self::assertSame('0', MediaSearchText::filename('0'));
    }
}
