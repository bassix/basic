<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\PropertyAccess\Exception\NoSuchPropertyException;
use Symfony\Component\PropertyAccess\PropertyAccess;

#[Group('critical')]
final class SettingsTest extends TestCase
{
    public function testValidSettingsKeepTheirValuesAndDeduplicateLocales(): void
    {
        $settings = new Settings('Site', 'de', ['de', 'en', 'de'], 'Europe/Berlin', '#0F766E');
        self::assertSame(['de', 'en'], $settings->locales);
        self::assertSame('#0F766E', $settings->themePrimary);
        self::assertFalse($settings->legalTerms);
        self::assertTrue($settings->legalShowTemplateNotice);
        self::assertSame(30, $settings->legalRetentionDays);
        self::assertTrue($settings->accountHeaderLink, 'R-91-05: the account entry is on by default.');
        self::assertSame('grid', $settings->blogView);
    }

    /** R-95-18 and R-95-19: the contact and anti-spam defaults are pinned here and in the seeder. */
    public function testContactAndAntispamDefaults(): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'Europe/Berlin');
        self::assertFalse($settings->contactConfirmation);
        self::assertTrue($settings->contactNotifyOperator);
        self::assertSame(365, $settings->contactRetentionDays);
        self::assertSame('off', $settings->antispamChallenge);
        self::assertSame([], $settings->antispamSpamWords);
        self::assertSame(50, $settings->budgetIntakePerHour);
        self::assertSame(250, $settings->budgetQueueMax);
        self::assertSame(25, $settings->budgetMailsPerHour);
        self::assertSame(['off', 'contact', 'all'], Settings::CHALLENGES);

        $changed = new Settings('Site', 'en', ['en'], 'Europe/Berlin', antispamChallenge: 'contact', antispamSpamWords: ['casino', 'casino', ' viagra '], budgetMailsPerHour: 1);
        self::assertSame(['casino', 'viagra'], $changed->antispamSpamWords);
        self::assertSame(1, $changed->budgetMailsPerHour);
    }

    /** @param array<string, mixed> $arguments */
    #[DataProvider('invalidSettings')]
    public function testInvalidSettingsAreRejected(array $arguments): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new Settings(...[...['siteName' => 'Site', 'defaultLocale' => 'en', 'locales' => ['en', 'de'], 'timezone' => 'Europe/Berlin'], ...$arguments]);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function invalidSettings(): iterable
    {
        yield 'default locale outside locales' => [['defaultLocale' => 'fr']];

        yield 'unsupported locale' => [['locales' => ['en', 'sv']]];

        yield 'empty site name' => [['siteName' => ' ']];

        yield 'site name too long' => [['siteName' => str_repeat('a', 101)]];

        yield 'contact retention above the bound' => [['contactRetentionDays' => 3651]];

        yield 'unknown timezone' => [['timezone' => 'Mars/Base']];

        yield 'theme seed is no color' => [['themePrimary' => 'url(x)']];

        yield 'retention below one day' => [['legalRetentionDays' => 0]];

        yield 'contact retention below one day' => [['contactRetentionDays' => 0]];

        yield 'unknown challenge mode' => [['antispamChallenge' => 'always']];

        yield 'unknown blog view' => [['blogView' => 'cards']];

        yield 'empty spam word' => [['antispamSpamWords' => ['ok', ' ']]];

        yield 'spam word too long' => [['antispamSpamWords' => [str_repeat('a', 101)]]];

        yield 'intake budget below one' => [['budgetIntakePerHour' => 0]];

        yield 'queue budget below one' => [['budgetQueueMax' => 0]];

        yield 'mail budget below one' => [['budgetMailsPerHour' => -1]];
    }

    /** ARCH-03: the probe from the review (budgetQueueMax = -1); a valid object cannot be driven into an invalid state from outside. */
    #[DataProvider('writes')]
    public function testNoPropertyIsWritableFromOutside(string $property, mixed $value): void
    {
        $settings = new Settings('Site', 'en', ['en'], 'Europe/Berlin');
        $before = clone $settings;

        try {
            PropertyAccess::createPropertyAccessor()->setValue($settings, $property, $value);
            self::fail('The property must not be writable from outside.');
        } catch (\Error|NoSuchPropertyException) {
            // property-access 8.1.12 refuses a read-only property itself; older releases let PHP raise the Error
            self::assertEquals($before, $settings);
        }
    }

    /** @return iterable<string, array{string, mixed}> */
    public static function writes(): iterable
    {
        yield 'queue budget -1' => ['budgetQueueMax', -1];

        yield 'mail budget 0' => ['budgetMailsPerHour', 0];

        yield 'site name' => ['siteName', ''];

        yield 'locales' => ['locales', ['xx']];

        yield 'blog view' => ['blogView', 'cards'];
    }

    /** @param \Closure(Settings): void $change */
    #[DataProvider('invalidChanges')]
    public function testEveryChangeOperationRefusesInvalidValuesAndKeepsTheState(\Closure $change): void
    {
        $settings = new Settings('Site', 'en', ['en', 'de'], 'Europe/Berlin');
        $before = clone $settings;

        try {
            $change($settings);
            self::fail('The operation must refuse the value.');
        } catch (\InvalidArgumentException) {
            self::assertEquals($before, $settings);
        }
    }

    /** @return iterable<string, array{\Closure(Settings): void}> */
    public static function invalidChanges(): iterable
    {
        $identity = static fn (string $name = 'Site', string $default = 'en', string $second = 'en', ?string $tertiary = null, ?string $font = null): \Closure => static fn (Settings $s) => $s->changeIdentity($name, $default, [$second], null, null, $tertiary, $font, true);
        $content = static fn (int $retention): \Closure => static fn (Settings $s) => $s->changeContent(false, true, $retention, false, true);

        yield 'content: unknown blog view' => [static fn (Settings $s) => $s->changeContent(true, false, 45, true, false, 'cards')];

        yield 'identity: locale outside the allowed set' => [$identity(second: 'sv')];

        yield 'identity: default locale not offered' => [$identity(default: 'de')];

        yield 'identity: empty name' => [$identity(name: ' ')];

        yield 'identity: theme seed is no color' => [$identity(tertiary: 'red')];

        yield 'identity: unknown typeface' => [$identity(font: 'comic')];

        yield 'content: retention below one day' => [$content(0)];

        yield 'security: unknown challenge' => [static fn (Settings $s) => $s->changeSecurity('always', [])];

        yield 'security: empty spam word' => [static fn (Settings $s) => $s->changeSecurity('off', ['ok', ' '])];

        yield 'contact budgets: queue max -1' => [static fn (Settings $s) => $s->changeContactBudgets(5, -1)];

        yield 'contact budgets: intake 0' => [static fn (Settings $s) => $s->changeContactBudgets(0, 5)];

        yield 'mail budget above the bound' => [static fn (Settings $s) => $s->changeMailBudget(Settings::BUDGET_MAX + 1)];

        yield 'contact budget above the bound' => [static fn (Settings $s) => $s->changeContactBudgets(Settings::BUDGET_MAX + 1, 5)];

        yield 'retention above the bound' => [$content(Settings::RETENTION_DAYS_MAX + 1)];

        yield 'too many spam words' => [static fn (Settings $s) => $s->changeSecurity('off', array_map(static fn (int $i): string => 'w' . $i, range(1, Settings::SPAM_WORDS_MAX + 1)))];

        yield 'spam word with a line break' => [static fn (Settings $s) => $s->changeSecurity('off', ["a\nb"])];

        yield 'name with a line break' => [$identity(name: "Si\nte")];

        yield 'mail budget: 0' => [static fn (Settings $s) => $s->changeMailBudget(0)];
    }

    public function testAValidChangeTouchesOnlyItsArea(): void
    {
        $settings = new Settings('Site', 'en', ['en', 'de'], 'Europe/Berlin');
        $settings->changeContactBudgets(7, 9);

        self::assertSame([7, 9, 25, 'Site'], [$settings->budgetIntakePerHour, $settings->budgetQueueMax, $settings->budgetMailsPerHour, $settings->siteName]);
    }
}
