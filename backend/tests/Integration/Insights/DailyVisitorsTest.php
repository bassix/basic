<?php

declare(strict_types=1);

namespace App\Tests\Integration\Insights;

use App\Core\Insights\Application\DailyVisitors;
use App\Core\Insights\Infrastructure\CacheDailyVisitors;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Cache\Adapter\AdapterInterface;
use Symfony\Component\Cache\Adapter\FilesystemAdapter;
use Symfony\Component\Finder\Finder;

/** The daily pseudonym (R-34-02): stable within a day for one truncated network, never across days, counted once. */
#[Group('critical')]
final class DailyVisitorsTest extends KernelTestCase
{
    protected function setUp(): void
    {
        $pool = self::getContainer()->get('insights.dedupe');
        self::assertInstanceOf(AdapterInterface::class, $pool);
        $pool->clear();
    }

    public function testThePseudonymIsStableWithinADayForOneNetworkAndDiffersAcrossNetworksPurposesAndDays(): void
    {
        $today = new \DateTimeImmutable('2031-03-04 10:00:00', new \DateTimeZone('UTC'));
        $tomorrow = $today->modify('+1 day');
        $pseudonym = $this->visitors()->pseudonym('203.0.113.10', 'visitor|desktop', $today);

        self::assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $pseudonym);
        self::assertSame($pseudonym, $this->visitors()->pseudonym('203.0.113.200', 'visitor|desktop', $today->modify('+9 hours')), 'IPv4 is truncated to the /24.');
        self::assertSame($this->visitors()->pseudonym('2001:db8:1:2::1', 'v', $today), $this->visitors()->pseudonym('2001:db8:1:ffff::9', 'v', $today), 'IPv6 is truncated to the /48.');
        self::assertSame($this->visitors()->pseudonym('203.0.113.10', 'v', $today), $this->visitors()->pseudonym('::ffff:203.0.113.10', 'v', $today));
        self::assertNotSame($pseudonym, $this->visitors()->pseudonym('203.0.114.10', 'visitor|desktop', $today));
        self::assertNotSame($pseudonym, $this->visitors()->pseudonym('203.0.113.10', 'visitor|mobile', $today));
        self::assertNotSame($pseudonym, $this->visitors()->pseudonym('203.0.113.10', 'visitor|desktop', $tomorrow), 'A new day has a new salt, so there is no link across days.');
    }

    public function testAPseudonymIsFirstSeenOncePerDay(): void
    {
        $today = new \DateTimeImmutable('2031-03-04 10:00:00', new \DateTimeZone('UTC'));
        $pseudonym = $this->visitors()->pseudonym('203.0.113.10', 'visitor|desktop', $today);

        self::assertTrue($this->visitors()->firstToday($pseudonym, $today));
        self::assertFalse($this->visitors()->firstToday($pseudonym, $today->modify('+5 hours')));
        self::assertTrue($this->visitors()->firstToday($pseudonym, $today->modify('+1 day')));
    }

    public function testNothingOfYesterdayRemainsOnDiskOnceTheNextDayBegins(): void
    {
        $pool = self::getContainer()->get('insights.dedupe');
        $directory = new \ReflectionProperty(FilesystemAdapter::class, 'directory')->getValue($pool);
        self::assertIsString($directory);
        $last = new \DateTimeImmutable('2031-03-04 23:59:59', new \DateTimeZone('UTC'));
        $pseudonym = $this->visitors()->pseudonym('203.0.113.10', 'visitor|desktop', $last);
        $this->visitors()->firstToday($pseudonym, $last);
        $files = static fn (): array => array_map(static fn (\SplFileInfo $file): string => (string) file_get_contents($file->getPathname()), iterator_to_array(Finder::create()->files()->in($directory), false));
        $salt = '';

        foreach ($files() as $content) {
            if (str_contains($content, 'salt-20310304') && 1 === preg_match('/[0-9a-f]{64}/', $content, $found)) {
                $salt = $found[0];
            }
        }
        self::assertNotSame('', $salt, 'The salt of the day is in the pool.');
        self::assertStringContainsString($pseudonym, implode("\n", $files()));

        // the salt and the pseudonym end with the day (one second here), the first request of the next day cleans up
        usleep(1_300_000);
        $this->visitors()->pseudonym('198.51.100.1', 'visitor|desktop', $last->modify('+1 second'));

        $left = implode("\n", $files());
        self::assertStringNotContainsString($salt, $left);
        self::assertStringNotContainsString($pseudonym, $left);
        self::assertStringContainsString('salt-20310305', $left, 'The new day has its own salt.');
    }

    public function testAtMostTheCapOfPseudonymsIsRecordedPerDay(): void
    {
        $today = new \DateTimeImmutable('2031-03-04 10:00:00', new \DateTimeZone('UTC'));
        $pool = self::getContainer()->get('insights.dedupe');
        self::assertInstanceOf(AdapterInterface::class, $pool);
        $count = $pool->getItem('count-20310304')->set(CacheDailyVisitors::SEEN_MAX)->expiresAfter(3600);
        $pool->save($count);

        self::assertFalse($this->visitors()->firstToday($this->visitors()->pseudonym('203.0.113.10', 'visitor|desktop', $today), $today), 'A full day records no further visitor and writes no file.');
    }

    private function visitors(): DailyVisitors
    {
        return self::getContainer()->get(DailyVisitors::class);
    }
}
