<?php

declare(strict_types=1);

namespace App\Tests\Unit\Insights;

use App\Core\Insights\Application\UsageHit;
use App\Core\Insights\Application\UserAgentClass;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The closed payload of `POST /api/telemetry`: what is stored is the normalized path and a bare host, everything else is refused (R-95-80..86). */
#[Group('critical')]
final class UsageHitTest extends TestCase
{
    private const array LOCALES = ['en', 'de'];

    /** @return iterable<string, array{string, string}> */
    public static function normalizedPaths(): iterable
    {
        yield 'language root' => ['/en', '/en'];

        yield 'trailing slash' => ['/de/about-us/', '/de/about-us'];

        yield 'percent-encoded slug' => ['/de/%C3%BCber-uns', '/de/%C3%BCber-uns'];

        yield 'confirmation without digits' => ['/en/newsletter/confirm/abcdefghijklmnopqrstuv', '/en/newsletter/confirm'];

        yield 'encoded route' => ['/de/newsletter%252Fpreferences%252Fcanary', '/:token'];

        yield 'clean task' => ['/en/newsletter/preferences', '/en/newsletter/preferences'];

        yield 'similar slug' => ['/en/newsletter/confirmation/about', '/en/newsletter/confirmation/about'];

        yield 'hex token' => ['/en/invitations/3f9a1c0d2b7e4a59c1d0', '/en/invitations/:token'];

        yield 'base64url token' => ['/en/link/Ab3dEf6hIj9kLm2nOp5qRs', '/en/link/:token'];

        yield 'e-mail address' => ['/en/profile/name%40example.invalid', '/en/profile/:token'];

        yield 'e-mail address, encoded twice' => ['/en/profile/name%2540example.invalid/edit', '/en/profile/:token/edit'];

        yield 'e-mail address behind an encoded slash' => ['/en/profile%2Fname%40example.invalid', '/en/:token'];

        yield 'telephone number' => ['/en/call/%2B49%20211%207654321', '/en/call/:token'];

        yield 'telephone number, encoded twice' => ['/en/call/%252B492117654321', '/en/call/:token'];

        yield 'telephone number without an encoded character' => ['/en/call/0211-7654321', '/en/call/:token'];

        yield 'telephone number that a second layer would hide' => ['/en/0211-7654321%2541', '/en/:token'];

        $long = str_repeat('x', 80) . '/' . str_repeat('y', 80);

        yield 'at the limit of the column, the rest is a mask' => ['/en/%40/' . $long . '/' . str_repeat('g-', 15), '/en/:token/' . $long . '/:token'];

        yield 'at the limit of the column, a person at the end is not counted for the page above' => ['/en/' . $long . '/' . str_repeat('g-', 15) . '/%40', '/en/' . $long . '/:token'];

        yield 'date is kept' => ['/en/events/20.11.2026', '/en/events/20.11.2026'];

        yield 'encoded percent sign is kept' => ['/en/100%25-natural', '/en/100%25-natural'];

        yield 'broken encoding is kept' => ['/en/b%FCro', '/en/b%FCro'];

        yield 'long slug is kept' => ['/en/blog/how-to-build-a-headless-website-with-symfony-and-angular', '/en/blog/how-to-build-a-headless-website-with-symfony-and-angular'];
    }

    #[DataProvider('normalizedPaths')]
    public function testAPathIsNormalizedAndTokensAndPersonsAreMasked(string $path, string $expected): void
    {
        self::assertSame($expected, $this->hit(['event' => 'pageview', 'path' => $path])->path);
    }

    /** @return iterable<string, array{array<string, mixed>, list<string>}> */
    public static function refusedPayloads(): iterable
    {
        yield 'query string' => [['event' => 'pageview', 'path' => '/en/search?q=canary-query'], ['path']];

        yield 'fragment' => [['event' => 'pageview', 'path' => '/en/about#team'], ['path']];

        yield 'no language prefix' => [['event' => 'pageview', 'path' => '/about'], ['path']];

        yield 'unknown language' => [['event' => 'pageview', 'path' => '/fr/about'], ['path']];

        yield 'dot segment' => [['event' => 'notfound', 'path' => '/en/../admin'], ['path']];

        yield 'markup' => [['event' => 'notfound', 'path' => '/en/<script>'], ['path']];

        yield 'too many segments' => [['event' => 'pageview', 'path' => '/en/a/b/c/d/e/f/g/h'], ['path']];

        yield 'too long' => [['event' => 'pageview', 'path' => '/en/' . str_repeat('a', 80) . '/' . str_repeat('b', 80) . '/' . str_repeat('c', 80)], ['path']];

        yield 'unknown event' => [['event' => 'click', 'path' => '/en'], ['event']];

        yield 'unknown field' => [['event' => 'pageview', 'path' => '/en', 'userId' => 'u-1'], ['payload']];

        yield 'path is no string' => [['event' => 'pageview', 'path' => ['/en']], ['path']];

        yield 'referrer is a URL' => [['event' => 'pageview', 'path' => '/en', 'referrer' => 'https://search.example/?q=canary-query'], ['referrer']];

        yield 'referrer with port' => [['event' => 'pageview', 'path' => '/en', 'referrer' => 'search.example:8080'], ['referrer']];

        yield 'referrer is an address' => [['event' => 'pageview', 'path' => '/en', 'referrer' => '203.0.113.9'], ['referrer']];

        yield 'nothing' => [[], ['event', 'path']];
    }

    /**
     * @param array<string, mixed> $payload
     * @param list<string>         $fields
     */
    #[DataProvider('refusedPayloads')]
    public function testAnythingOutsideTheShapeIsRefusedNotRepaired(array $payload, array $fields): void
    {
        try {
            $this->hit($payload);
            self::fail('The payload must be refused.');
        } catch (Rejected $rejected) {
            self::assertSame(Rejection::Validation, $rejected->reason);
            self::assertSame($fields, array_column($rejected->violations, 'field'));
        }
    }

    public function testAMissingPageMayOmitTheLanguagePrefix(): void
    {
        $hit = $this->hit(['event' => 'notfound', 'path' => '/wp-login.php']);

        self::assertSame([UsageHit::NOT_FOUND, '/wp-login.php'], [$hit->kind, $hit->path]);
        self::assertSame('/:token', $this->hit(['event' => 'notfound', 'path' => '/name%40example.invalid'])->path);
    }

    public function testAReferrerIsReducedToTheLowerCaseHostWithoutWwwAndTheOwnSiteIsNone(): void
    {
        self::assertSame('search.example', $this->hit(['event' => 'pageview', 'path' => '/en', 'referrer' => 'WWW.Search.Example'])->referrer);
        self::assertNull($this->hit(['event' => 'pageview', 'path' => '/en', 'referrer' => 'www.example.org'])->referrer);
        self::assertNull($this->hit(['event' => 'pageview', 'path' => '/en'])->referrer);
    }

    public function testTheUserAgentIsReducedToBotMobileOrDesktop(): void
    {
        self::assertSame('bot', UserAgentClass::of(''));
        self::assertSame('bot', UserAgentClass::of('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'));
        self::assertSame('bot', UserAgentClass::of('curl/8.4.0'));
        self::assertSame('mobile', UserAgentClass::of('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'));
        self::assertSame('desktop', UserAgentClass::of('Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'));
    }

    /** @param array<string, mixed> $payload */
    private function hit(array $payload): UsageHit
    {
        return UsageHit::fromPayload($payload, self::LOCALES, 'example.org');
    }
}
