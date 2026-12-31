<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Domain\NavigationEntry;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class NavigationEntryTest extends TestCase
{
    private const string ID = '019a5ba0-0774-7000-8000-000000000001';

    public function testLabelsArePlainTextAndHttpsCanOpenANewTab(): void
    {
        $entry = new NavigationEntry(self::ID, ['en' => ' <News> ', 'de' => 'Nachrichten'], 'link', 'HTTPS://example.invalid/news?q=one#top', newTab: true);
        self::assertSame(['en' => '<News>', 'de' => 'Nachrichten'], $entry->labels);
        self::assertTrue($entry->external());
        self::assertTrue($entry->newTab);
    }

    public function testRelativeTargetsPreserveTheirQueryAndFragment(): void
    {
        foreach (['/contact', 'contact', '/news?reference=https://example.invalid#top'] as $value) {
            $entry = new NavigationEntry(self::ID, ['en' => 'Contact'], 'link', $value);
            self::assertSame($value, $entry->targetValue);
            self::assertFalse($entry->external());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function unsafeTargets(): iterable
    {
        foreach (['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hello', '//other.invalid', 'https://name@example.invalid', 'http://example.invalid', "https://example.invalid/\nnext", '/path%0d%0aheader', '/\\other.invalid', ' https://example.invalid', 'java%73cript:alert(1)'] as $index => $value) {
            yield (string) $index => [$value];
        }
    }

    #[DataProvider('unsafeTargets')]
    public function testUnsafeTargetsCannotBeStored(string $value): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new NavigationEntry(self::ID, ['en' => 'News'], 'link', $value);
    }

    public function testAnInternalPageCannotRequestANewTab(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new NavigationEntry(self::ID, ['en' => 'Blog'], 'page', 'blog', newTab: true);
    }

    public function testOnlySupportedNonemptyLabelsAreStored(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new NavigationEntry(self::ID, ['unknown' => 'News'], 'page', 'blog');
    }

    public function testAGroupStoresItsAddressSettingAndOtherTargetsRefuseOne(): void
    {
        $address = ['enabled' => true, 'slugs' => ['en' => ['slug' => 'news', 'automatic' => true]], 'mode' => 'overview', 'depth' => 'all_levels'];
        self::assertSame($address, new NavigationEntry(self::ID, ['en' => 'News'], 'group', '', address: $address)->address);
        self::assertNull(new NavigationEntry(self::ID, ['en' => 'News'], 'group', '')->address, 'No address means the legacy Off behavior.');

        foreach ([
            [$address, 'link', 'https://example.org/'],
            [[...$address, 'mode' => 'teaser'], 'group', ''],
            [[...$address, 'depth' => 'deep'], 'group', ''],
            [[...$address, 'enabled' => 1], 'group', ''],
            [[...$address, 'slugs' => ['de' => ['slug' => 'news', 'automatic' => true]]], 'group', ''],
            [[...$address, 'slugs' => ['en' => ['slug' => 'Not Valid', 'automatic' => false]]], 'group', ''],
            [[...$address, 'extra' => true], 'group', ''],
        ] as [$bad, $type, $value]) {
            try {
                new NavigationEntry(self::ID, ['en' => 'News'], $type, $value, address: $bad);
                self::fail('Invalid address accepted.');
            } catch (\InvalidArgumentException $error) {
                self::assertStringStartsWith('Invalid', $error->getMessage());
            }
        }
    }
}
