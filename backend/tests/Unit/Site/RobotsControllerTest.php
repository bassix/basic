<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Presentation\Api\RobotsController;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class RobotsControllerTest extends TestCase
{
    /** @return iterable<string, array{string, bool}> */
    public static function policies(): iterable
    {
        yield 'explicit production' => ['0', false];

        yield 'development and staging' => ['1', true];

        yield 'missing policy' => ['', true];

        yield 'unknown policy' => ['unexpected', true];
    }

    #[DataProvider('policies')]
    public function testOnlyAnExplicitIndexablePolicyAllowsCrawling(string $policy, bool $blocked): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn(new Settings('Synthetic', 'en', ['en', 'de'], 'UTC'));
        $response = (new RobotsController(new GetSite($site, 'https://public.example/private-path'), $policy))();

        self::assertSame(200, $response->getStatusCode());
        self::assertSame("User-agent: *\nDisallow:" . ($blocked ? ' /' : '') . "\nSitemap: https://public.example/sitemap.xml\n", $response->getContent());
        self::assertSame($blocked ? 'noindex, nofollow' : null, $response->headers->get('X-Robots-Tag'));
    }

    public function testAnInvalidConfiguredOriginFailsClosedWithoutAdvertisingAnUntrustedUrl(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn(new Settings('Synthetic', 'en', ['en'], 'UTC'));
        $response = (new RobotsController(new GetSite($site, 'https://secret-canary@untrusted.example'), '0'))();

        self::assertSame(503, $response->getStatusCode());
        self::assertSame("User-agent: *\nDisallow: /\n", $response->getContent());
        self::assertSame('noindex, nofollow', $response->headers->get('X-Robots-Tag'));
    }
}
