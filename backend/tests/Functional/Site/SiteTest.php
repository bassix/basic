<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Domain\CookieNotice;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class SiteTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testSeededSettingsReturnExactlyTheAllowlistWithCacheHeaders(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertSame(['no-cache', 'public'], $this->cacheDirectives($response));
        self::assertResponseHasHeader('etag');
        self::assertSame([
            'siteName'      => 'Basic Demo',
            'defaultLocale' => 'en',
            'locales'       => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'],
            'timezone'      => 'Europe/Berlin',
            'theme'         => ['seeds' => ['primary' => null, 'secondary' => null, 'tertiary' => null], 'fontPreset' => null],
            'legal'         => ['templateNotice' => true, 'terms' => false],
            'account'       => ['headerLink' => true, 'registration' => 'invitation'],
            'blog'          => ['view' => 'grid', 'origin' => 'http://localhost', 'paths' => []],
            'home'          => ['paths' => [], 'starter' => true, 'modules' => [
                ['id' => 'website', 'state' => 'on'],
                ['id' => 'admin', 'state' => 'on'],
                ['id' => 'email', 'state' => 'on'],
                ['id' => 'customers', 'state' => 'off'],
                ['id' => 'contact', 'state' => 'on'],
                ['id' => 'pages', 'state' => 'on'],
                ['id' => 'blog', 'state' => 'on'],
                ['id' => 'comments', 'state' => 'unavailable'],
                ['id' => 'media', 'state' => 'on'],
                ['id' => 'newsletter', 'state' => 'on'],
                ['id' => 'statistics', 'state' => 'on'],
            ]],
            'insights'          => ['enabled' => true, 'respectPrivacySignals' => true],
            'modules'           => ['newsletter', 'statistics', 'contact', 'blog'],
            'cookieNotice'      => ['enabled' => false, 'version' => CookieNotice::version([]), 'texts' => []],
            'contact'           => ['requireAcknowledgement' => false],
            'defaultShareImage' => null,
        ], $response->toArray());
        // Internal settings and contacts stay outside this positive field list.
        $withoutNotice = $response->toArray();
        unset($withoutNotice['cookieNotice']);
        self::assertDoesNotMatchRegularExpression('/@|[0-9]{6,}/', json_encode($withoutNotice, JSON_THROW_ON_ERROR));
    }

    public function testUnsupportedAcceptLanguageDoesNotChangeTheResponse(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $plain = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']])->getContent();

        foreach (['xx-YY', 'sv;q=0.9, ja;q=0.8', 'it', 'nl', '*', str_repeat('de,', 50)] as $language) {
            $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json', 'Accept-Language' => $language]]);
            self::assertResponseStatusCodeSame(200);
            self::assertSame($plain, $response->getContent(), $language);
        }
    }

    public function testDefaultLocaleAndLocalesComeFromTheSettings(): void
    {
        $client = self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new Settings('Zweisprachig', 'de', ['de', 'en'], 'Europe/Berlin'));
        $em->flush();
        $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json', 'Accept-Language' => 'nl']]);

        self::assertResponseStatusCodeSame(200);
        $data = $response->toArray();
        self::assertSame('Zweisprachig', $data['siteName']);
        self::assertSame('de', $data['defaultLocale']);
        self::assertSame(['de', 'en'], $data['locales']);
        self::assertSame(['seeds' => ['primary' => null, 'secondary' => null, 'tertiary' => null], 'fontPreset' => null], $data['theme']);
        self::assertSame(['templateNotice' => true, 'terms' => false], $data['legal']);
        self::assertSame(['headerLink' => true, 'registration' => 'invitation'], $data['account'], 'The account entry is on by default (R-91-05).');
    }

    public function testTheConfiguredOriginNeverUsesVisitorHostOrForwardingHeaders(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $response = $client->request('GET', '/api/site', ['headers' => [
            'Accept' => 'application/json',
            'Host'   => 'poison.example', 'X-Forwarded-Host' => 'forwarded.example', 'X-Forwarded-Proto' => 'https',
        ]]);
        self::assertResponseStatusCodeSame(200);
        self::assertSame('http://localhost', $response->toArray()['blog']['origin']);
        self::assertStringNotContainsString('poison.example', $response->getContent());
        self::assertStringNotContainsString('forwarded.example', $response->getContent());
    }

    public function testTheAccountEntrySwitchedOffIsPublic(): void
    {
        $client = self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($settings = new Settings('Ohne Konto', 'de', ['de'], 'Europe/Berlin', accountHeaderLink: false));
        self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->saveSettings($settings);

        self::assertSame(['headerLink' => false, 'registration' => 'invitation'], $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']])->toArray()['account']);
    }

    public function testThePersistedTimezoneAndLegalSwitchesArePublicButRetentionStaysHidden(): void
    {
        $client = self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new Settings('Kanzlei', 'de', ['de'], 'Pacific/Chatham', legalTerms: true, legalShowTemplateNotice: false, legalRetentionDays: 3111));
        $em->flush();
        $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        $data = $response->toArray();
        self::assertSame(['templateNotice' => false, 'terms' => true], $data['legal'], 'The terms switch is public as a boolean, nothing else of the document.');
        self::assertSame('Pacific/Chatham', $data['timezone']);
        self::assertSame([
            'siteName', 'defaultLocale', 'locales', 'timezone', 'theme', 'legal',
            'account', 'blog', 'home', 'insights', 'modules', 'cookieNotice', 'contact', 'defaultShareImage',
        ], array_keys($data));

        foreach (['3111', 'legalTerms', 'legalRetentionDays'] as $hidden) {
            self::assertStringNotContainsString($hidden, $response->getContent());
        }
    }

    public function testConditionalRequestWithTheETagAnswersNotModified(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $first = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);
        $etag = $first->getHeaders()['etag'][0];
        $second = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json', 'If-None-Match' => $etag]]);

        self::assertSame(304, $second->getStatusCode());
    }

    public function testPublicModuleAllowlistFollowsSwitchesAndChangesTheETag(): void
    {
        $client = self::createClient();
        $client->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $first = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);
        $etag = $first->getHeaders()['etag'][0];

        foreach (['newsletter', 'statistics', 'contact', 'blog'] as $module) {
            self::getContainer()->get(ModuleStates::class)->save($module, false);
        }
        $off = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json', 'If-None-Match' => $etag]]);
        self::assertSame(200, $off->getStatusCode());
        self::assertSame('off', array_column($off->toArray()['home']['modules'], 'state', 'id')['blog']);
        self::assertSame([], $off->toArray()['modules']);
        self::assertSame(['no-cache', 'public'], $this->cacheDirectives($off));
        self::getContainer()->get(ModuleStates::class)->save('newsletter', true);
        self::assertSame(['newsletter'], $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']])->toArray()['modules']);
    }

    public function testMissingSettingsAnswerAGenericUncachedProblem404(): void
    {
        $response = self::createClient()->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(404);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertResponseHeaderSame('cache-control', 'no-store, private');
        self::assertSame(['type' => 'about:blank', 'title' => 'Not Found', 'status' => 404, 'detail' => 'The requested resource was not found.'], $response->toArray(false));
        self::assertResponseNotHasHeader('etag');
    }

    public function testEnabledContactPolicyExposesOnlyItsConfiguredBoolean(): void
    {
        $client = self::createClient(['contact_acknowledgement' => true]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $response = $client->request('GET', '/api/site', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(200);
        self::assertSame(['requireAcknowledgement' => true], $response->toArray()['contact']);
        self::assertSame(['no-cache', 'public'], $this->cacheDirectives($response));
        self::assertResponseHasHeader('etag');

        foreach (['require_acknowledgement', 'attachments', 'contactRecipients'] as $private) {
            self::assertStringNotContainsString($private, $response->getContent());
        }
    }

    public function testWritesAreNotAllowed(): void
    {
        self::createClient()->request('POST', '/api/site', ['json' => ['siteName' => 'Unwanted']]);
        self::assertResponseStatusCodeSame(405);
        self::assertSame(0, self::getContainer()->get(EntityManagerInterface::class)->getRepository(Settings::class)->count([]));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): \Symfony\Component\HttpKernel\KernelInterface
    {
        return true === ($options['contact_acknowledgement'] ?? false)
            ? new \App\Tests\Support\ContactAcknowledgementKernel(true)
            : parent::createKernel($options);
    }

    /** @return list<string> sorted Cache-Control directives (the order is up to Symfony) */
    private function cacheDirectives(ResponseInterface $response): array
    {
        $directives = array_map(trim(...), explode(',', $response->getHeaders()['cache-control'][0]));
        sort($directives);

        return $directives;
    }
}
