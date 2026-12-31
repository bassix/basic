<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Domain\CookieNotice;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CookieNoticeTest extends TestCase
{
    public function testPreferenceDisclosureCopyInvalidatesThePreviousStandardVersion(): void
    {
        self::assertSame(2, CookieNotice::COPY_VERSION);
        $previous = 'v-' . strtr(hash('sha256', json_encode([1, ['necessary', 'external-media'], []], \JSON_THROW_ON_ERROR)), '0123456789abcdef', 'abcdefghijklmnop');
        self::assertNotSame($previous, CookieNotice::version([]));
    }

    public function testTheNoticeIsOffAndChangingCopyAdvancesTheVersionOnlyOnce(): void
    {
        $settings = new Settings('Site', 'en', ['en', 'de'], 'Europe/Berlin');
        self::assertFalse($settings->cookieNoticeEnabled);
        self::assertSame([], $settings->cookieNoticeTexts);
        $settings->changeCookieNotice(true, ['en' => ' Notice ', 'de' => '']);
        self::assertSame(['en' => 'Notice'], $settings->cookieNoticeTexts);
        self::assertSame(2, $settings->cookieNoticeVersion);
        $settings->changeCookieNotice(false, ['de' => '', 'en' => 'Notice']);
        self::assertSame(2, $settings->cookieNoticeVersion);
        $settings->changeCookieNotice(true, ['en' => 'Changed']);
        self::assertSame(3, $settings->cookieNoticeVersion);
    }

    public function testPublicVersionsIdentifyTheNormalizedCopyIndependentOfSaveOrderAndSwitch(): void
    {
        $settings = new Settings('Site', 'en', ['en', 'de'], 'Europe/Berlin');
        $empty = CookieNotice::version($settings->cookieNoticeTexts);
        $settings->changeCookieNotice(true, ['en' => ' Notice ', 'de' => 'Hinweis']);
        $published = CookieNotice::version($settings->cookieNoticeTexts);
        self::assertNotSame($empty, $published);
        self::assertMatchesRegularExpression('/^v-[a-p]{64}$/D', $published);
        self::assertDoesNotMatchRegularExpression('/[0-9]/', $published);
        $settings->changeCookieNotice(false, ['de' => 'Hinweis', 'en' => 'Notice']);
        self::assertSame($published, CookieNotice::version($settings->cookieNoticeTexts));
        $settings->changeCookieNotice(true, ['en' => 'Other notice', 'de' => 'Hinweis']);
        self::assertNotSame($published, CookieNotice::version($settings->cookieNoticeTexts));
    }

    public function testTheModelRefusesLongOrNonPlainCopyWithoutChangingSettings(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'Europe/Berlin');

        foreach ([['en' => str_repeat('a', 401)], ['xx' => 'Unknown'], ['en' => '<script>'], ['en' => "line\nbreak"]] as $texts) {
            try {
                $settings->changeCookieNotice(true, $texts);
                self::fail('Invalid copy was accepted.');
            } catch (\InvalidArgumentException) {
                self::assertFalse($settings->cookieNoticeEnabled);
                self::assertSame([], $settings->cookieNoticeTexts);
                self::assertSame(1, $settings->cookieNoticeVersion);
            }
        }
        self::assertNull(CookieNotice::textsProblem(['en' => str_repeat('a', 400)]));
    }
}
