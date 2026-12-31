<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Presentation\Api\BlogSitemapController;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\StarterSitemap;
use App\Core\Site\Application\ProjectSitemap;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\SitemapEntries;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\HttpFoundation\Request;

#[Group('critical')]
final class ProjectSitemapTest extends TestCase
{
    private const string HEX_CREDENTIAL = 'deadbeefcafebabe-cafebabedeadbeef';

    private const array PUBLIC_ROUTES = [
        'project.offer' => [
            'de' => ['path' => 'angebot/{slug}', 'published_slugs' => ['public-product', self::HEX_CREDENTIAL]],
            'en' => ['path' => 'services/{slug}', 'published_slugs' => ['public-product']],
            'fr' => ['path' => 'services/{slug}', 'published_slugs' => ['public-product']],
        ],
        'project.pricing'      => ['fr' => ['path' => 'services/price-list']],
        'project.home'         => ['de' => ['path' => 'angebot']],
        'private.core'         => ['de' => ['path' => 'newsletter']],
        'private.unregistered' => ['de' => ['path' => 'unregistered/private']],
        'private.host'         => ['de' => ['path' => '//outside.example.org/de/angebot']],
        'private.query'        => ['de' => ['path' => 'angebot?preview=CANARY-SITEMAP-QUERY']],
        'private.newline'      => ['de' => ['path' => 'angebot/%0A']],
        'private.token'        => ['de' => ['path' => 'angebot/' . self::HEX_CREDENTIAL]],
    ];

    /** @return iterable<string, array{list<string>}> */
    public static function languages(): iterable
    {
        yield 'one enabled language' => [['de']];

        yield 'several enabled languages' => [['de', 'en']];
    }

    /** @param list<string> $languages */
    #[DataProvider('languages')]
    public function testPublishedProjectRoutesFollowStarterEntriesAndOnlyOfferEnabledLanguages(array $languages): void
    {
        $route = ['route' => 'project.offer', 'locale' => 'de', 'slug' => 'public-product', 'alternates' => [
            ['route' => 'project.offer', 'locale' => 'de', 'slug' => 'public-product'],
            ['route' => 'project.offer', 'locale' => 'en', 'slug' => 'public-product'],
            ['route' => 'project.offer', 'locale' => 'fr', 'slug' => 'public-product'],
        ]];
        $starter = self::createStub(StarterSitemap::class);
        $starter->method('sitemap')->willReturn([['path' => '/de/angebot', 'locale' => 'de', 'alternates' => []]]);
        $source = self::createStub(SitemapEntries::class);
        $source->method('entries')->willReturn([
            $route,
            $route,
            ['route' => 'project.home', 'locale' => 'de', 'alternates' => $route['alternates']],
            ['route' => 'project.pricing', 'locale' => 'fr', 'alternates' => []],
        ]);
        $merged = new ProjectSitemap([$source], new SiteLanguages($languages), new NullLogger(), new ReservedPaths(['angebot', 'services']), self::PUBLIC_ROUTES);
        $controller = new BlogSitemapController($starter, 'https://site.example.org', project: $merged);

        $xml = $controller(Request::create('https://wrong.example.org/sitemap.xml'))->getContent();
        self::assertIsString($xml);
        $parsed = simplexml_load_string($xml);
        self::assertNotFalse($parsed);
        self::assertSame(['https://site.example.org/de/angebot', 'https://site.example.org/de/angebot/public-product'], array_map(strval(...), (array) $parsed->xpath('//*[local-name()="loc"]')));
        self::assertStringContainsString('hreflang="de" href="https://site.example.org/de/angebot/public-product"', $xml);
        self::assertSame(\in_array('en', $languages, true), str_contains($xml, 'hreflang="en"'));
        self::assertStringNotContainsString('hreflang="fr"', $xml);
    }

    /** @return iterable<string, array{string, ?string}> */
    public static function unpublished(): iterable
    {
        yield 'unknown route' => ['project.access', null];

        yield 'raw URL in place of a name' => ['/de/newsletter/confirm/Q0FOQVJZLVRPS0VOLTEyMzQ', null];

        yield 'unregistered project prefix' => ['private.unregistered', null];

        yield 'registered Core prefix' => ['private.core', null];

        yield 'protocol-relative registry path' => ['private.host', null];

        yield 'query in registry path' => ['private.query', null];

        yield 'encoded newline in registry path' => ['private.newline', null];

        yield 'missing slug' => ['project.offer', null];

        yield 'extra slug' => ['project.home', 'public-product'];

        yield 'unlisted lowercase capability' => ['project.offer', 'sixteen-letters'];

        yield 'explicitly listed hex credential' => ['project.offer', self::HEX_CREDENTIAL];

        yield 'hex credential in fixed path' => ['private.token', null];

        yield 'opaque bearer canary' => ['project.offer', 'dGhpc19pc19hX2NhbmFyeQ'];

        yield 'padded Base64URL credential' => ['project.offer', 'c29tZXNlY3JldA%3D%3D'];

        yield 'UUID capability' => ['project.offer', '00000000-0000-4000-8000-000000000001'];

        yield 'encoded separator' => ['project.offer', 'public-product%2F'];
    }

    #[DataProvider('unpublished')]
    public function testUnpublishedEntriesCannotReachTheSitemapOrLogs(string $route, ?string $slug): void
    {
        $location = ['route' => $route, 'locale' => 'de'];

        if (null !== $slug) {
            $location['slug'] = $slug;
        }

        $source = self::createStub(SitemapEntries::class);
        $source->method('entries')->willReturn([
            $location + ['alternates' => []],
            ['route' => 'project.offer', 'locale' => 'de', 'slug' => 'public-product', 'alternates' => [$location]],
        ]);
        $logger = $this->createMock(LoggerInterface::class);
        $logger->expects(self::exactly(2))->method('warning')->with('Rejected invalid project sitemap entry.', []);
        $starter = self::createStub(StarterSitemap::class);
        $starter->method('sitemap')->willReturn([]);
        $controller = new BlogSitemapController(
            $starter,
            'https://site.example.org',
            project: new ProjectSitemap([$source], new SiteLanguages(['de']), $logger, new ReservedPaths(['angebot', 'services', 'newsletter']), self::PUBLIC_ROUTES),
        );

        $xml = $controller(Request::create('/sitemap.xml'))->getContent();
        self::assertIsString($xml);
        self::assertStringNotContainsString('<loc>', $xml);
    }
}
