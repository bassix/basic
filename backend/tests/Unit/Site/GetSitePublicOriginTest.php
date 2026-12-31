<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GetSitePublicOriginTest extends TestCase
{
    #[DataProvider('origins')]
    public function testOnlyTheConfiguredPublicOriginIsProjected(string $base, ?string $expected): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('settings')->willReturn(new Settings('Demo', 'en', ['en'], 'UTC'));
        $data = (new GetSite($site, $base))();
        self::assertNotNull($data);
        self::assertSame(['view' => 'grid', 'origin' => $expected], $data['blog']);
        self::assertStringNotContainsString('userinfo-canary', json_encode($data, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('private-path', json_encode($data, \JSON_THROW_ON_ERROR));
    }

    /** @return iterable<string, array{string, ?string}> */
    public static function origins(): iterable
    {
        yield 'configured HTTPS' => ['https://published.example/private-path', 'https://published.example'];

        yield 'explicit port' => ['https://published.example:8443/site/', 'https://published.example:8443'];

        yield 'IPv6' => ['https://[::1]:10210/site', 'https://[::1]:10210'];

        yield 'native test origin' => ['http://localhost:10266', 'http://localhost:10266'];

        yield 'missing' => ['', null];

        yield 'userinfo' => ['https://userinfo-canary@published.example', null];

        yield 'query' => ['https://published.example?userinfo-canary', null];

        yield 'fragment' => ['https://published.example#userinfo-canary', null];

        yield 'unsafe scheme' => ['javascript:alert(1)', null];
    }
}
