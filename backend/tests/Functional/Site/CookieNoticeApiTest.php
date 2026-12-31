<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Application\AdministerSettings;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Domain\CookieNotice;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\DoctrineSiteRepository;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class CookieNoticeApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOverlappingSavesPublishDistinctVersionsForTheirStoredCopy(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $first = $container->get(EntityManagerInterface::class);
        $second = new EntityManager($first->getConnection(), $first->getConfiguration());
        $firstSite = new DoctrineSiteRepository($first, self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class));
        $secondSite = new DoctrineSiteRepository($second, self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class));
        $firstSnapshot = $firstSite->settings();
        $secondSnapshot = $secondSite->settings();
        self::assertInstanceOf(Settings::class, $firstSnapshot);
        self::assertInstanceOf(Settings::class, $secondSnapshot);
        self::assertNotSame($firstSnapshot, $secondSnapshot);
        self::assertSame($firstSnapshot->cookieNoticeVersion, $secondSnapshot->cookieNoticeVersion);
        $legal = $container->get(LegalContent::class);
        $locks = new LockFactory(new InMemoryStore());
        $firstSave = new AdministerSettings($firstSite, $legal, $locks);
        $secondSave = new AdministerSettings($secondSite, $legal, $locks);
        $content = $firstSave->read('content');
        self::assertIsArray($content);
        unset($content['legal']['termsAvailable']);
        $content['cookieNotice'] = ['enabled' => true, 'texts' => ['en' => 'First overlapping notice']];

        $firstSave->replace('content', $content);
        $publishedFirst = new GetSite($firstSite)();
        $content['cookieNotice']['texts']['en'] = 'Second overlapping notice';
        $secondSave->replace('content', $content);
        $first->clear();
        $publishedSecond = new GetSite($firstSite)();
        self::assertIsArray($publishedFirst);
        self::assertIsArray($publishedSecond);
        self::assertSame(['en' => 'First overlapping notice'], $publishedFirst['cookieNotice']['texts']);
        self::assertSame(['en' => 'Second overlapping notice'], $publishedSecond['cookieNotice']['texts']);
        self::assertNotSame($publishedFirst['cookieNotice']['version'], $publishedSecond['cookieNotice']['version']);
        self::assertSame($firstSnapshot->cookieNoticeVersion + 1, $secondSnapshot->cookieNoticeVersion);
    }

    public function testConsentCookieDoesNotEnterRequestLogs(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $value = 'v1-2.1';
        $response = $client->request('GET', '/api/site', [
            'headers' => ['Accept' => 'application/json', 'Cookie' => 'bx_consent=' . $value],
        ]);

        self::assertSame(200, $response->getStatusCode());

        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $records = $logs->getRecords();
        self::assertNotEmpty($records);
        self::assertStringNotContainsString($value, json_encode($records, JSON_THROW_ON_ERROR));
    }

    public function testContentPermissionsValidationPersistenceVersionAndCustomPrivacy(): void
    {
        $client = self::createClient();
        $client->disableReboot();
        $client->setDefaultOptions(['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $path = '/api/admin/settings/content';
        self::assertSame(401, $client->request('GET', $path)->getStatusCode());
        self::signInAs($client, self::staff('notice-admin@example.org'));
        $privacy = $client->request('GET', '/api/legal/en/privacy')->toArray()['bodyHtml'];
        $content = $client->request('GET', $path)->toArray();
        self::assertFalse($content['cookieNotice']['enabled']);
        self::assertTrue($content['cookieNotice']['customPrivacy'], 'The project privacy fixture is custom.');
        $security = $client->request('GET', '/api/admin/settings/security')->toArray();
        self::assertSame($content['cookieNotice']['customPrivacy'], $security['usagePrivacy']['ownText']);
        self::assertSame(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], $content['cookieNotice']['locales']);
        unset($content['legal']['termsAvailable']);
        $content['cookieNotice'] = ['enabled' => true, 'texts' => ['en' => 'Custom notice']];
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => $content];
        self::assertSame(200, $client->request('PUT', $path, $options)->getStatusCode());
        $site = $client->request('GET', '/api/site')->toArray();
        self::assertSame([
            'enabled' => true,
            'version' => CookieNotice::version(['en' => 'Custom notice']),
            'texts'   => ['en' => 'Custom notice'],
        ], $site['cookieNotice']);
        self::assertArrayNotHasKey('customPrivacy', $site['cookieNotice']);
        self::assertArrayNotHasKey('locales', $site['cookieNotice']);
        self::assertSame($privacy, $client->request('GET', '/api/legal/en/privacy')->toArray()['bodyHtml']);
        self::assertSame(200, $client->request('PUT', $path, $options)->getStatusCode());
        self::assertSame($site['cookieNotice']['version'], $client->request('GET', '/api/site')->toArray()['cookieNotice']['version']);

        foreach ([['enabled' => 'yes'], ['texts' => ['en' => str_repeat('a', 401)]], ['texts' => ['xx' => 'Unknown']]] as $bad) {
            $options['json']['cookieNotice'] = $bad + $content['cookieNotice'];
            self::assertSame(422, $client->request('PUT', $path, $options)->getStatusCode());
            self::assertSame($site['cookieNotice'], $client->request('GET', '/api/site')->toArray()['cookieNotice']);
        }
        $content['cookieNotice']['texts']['en'] = 'Changed notice';
        $options['json'] = $content;
        self::assertSame(200, $client->request('PUT', $path, $options)->getStatusCode());
        $changed = $client->request('GET', '/api/site')->toArray()['cookieNotice'];
        self::assertSame(['en' => 'Changed notice'], $changed['texts']);
        self::assertNotSame($site['cookieNotice']['version'], $changed['version']);
        unset($options['json']['cookieNotice']);
        self::assertSame(200, $client->request('PUT', $path, $options)->getStatusCode());
        self::assertTrue($client->request('GET', '/api/site')->toArray()['cookieNotice']['enabled']);
    }
}
